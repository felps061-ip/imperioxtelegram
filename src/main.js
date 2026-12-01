import { isValidCpf, maskCpf, normalizeCpf } from "./cpf.js";
import fs from "node:fs/promises";
import path from "node:path";
import { parseIncomingText } from "./commands.js";
import { calculateDebtBalance, formatBrazilianCurrency } from "./debt-calculator.js";
import { loadConfig } from "./config.js";
import { QueueFullError } from "./errors.js";
import { InMemoryJobQueue } from "./job-queue.js";
import { getLocalApplicationDirectory, loadLocalEnvironment } from "./local-environment.js";
import { createLogger } from "./logger.js";
import { PromobankWorker } from "./promobank-worker.js";
import { WhatsAppClient } from "./whatsapp-client.js";

function publicFailureMessage(code) {
  if (["LOGIN_REQUIRED", "LOGIN_FAILED", "LOGIN_PAGE_UNAVAILABLE"].includes(code)) {
    return "A sessao do Promobank precisa do login manual da TI no Chrome dedicado.";
  }
  if (code === "NO_ACTIVE_ENROLLMENTS") return "nenhuma matricula ativa foi encontrada para este CPF.";
  if (code === "QUERY_TIMEOUT") return "O Promobank nao disponibilizou a impressao no prazo.";
  return "Nao foi possivel concluir a consulta. A TI verificara o erro.";
}

async function run() {
  loadLocalEnvironment();
  const config = loadConfig();
  const logDirectory = path.join(getLocalApplicationDirectory(), "logs");
  await fs.mkdir(logDirectory, { recursive: true });
  const logFile = path.join(logDirectory, "bot-" + new Date().toISOString().slice(0, 10) + ".log");
  const logger = createLogger({ level: config.logLevel, filePath: logFile });
  const worker = new PromobankWorker({ config: config.promobank, logger });
  const whatsapp = new WhatsAppClient({ config: config.whatsapp, logger });

  const queue = new InMemoryJobQueue({
    logger,
    maxPending: config.queue.maxPending,
    handler: async (job) => {
      const groupDelivery = job.deliveryMode === "group";
      const contactRequest = job.requestType === "contacts";
      const siapeRequest = job.requestType === "siape";
      const benefitName = siapeRequest ? "SIAPE" : "INSS";
      const protocolMessage = groupDelivery
        ? undefined
        : await whatsapp.sendPrivateText(
          job.sourceMessage,
          contactRequest
            ? `Protocolo ${job.protocol}: iniciando a consulta de contatos de ${job.cpfMasked}.`
            : `Protocolo ${job.protocol}: iniciando a consulta ${benefitName} de ${job.cpfMasked}.`,
        );

      try {
        if (contactRequest) {
          const phones = await worker.fetchContactPhones(job.cpf, job.protocol);
          const resultText = phones.length > 0
            ? `Protocolo ${job.protocol} - telefones encontrados para ${job.cpfMasked}:\n${phones.join("\n")}`
            : `Protocolo ${job.protocol}: nenhum telefone encontrado para ${job.cpfMasked}.`;
          const resultMessage = groupDelivery
            ? await whatsapp.sendGroupText(job.sourceMessage, resultText)
            : await whatsapp.sendPrivateText(job.sourceMessage, resultText);
          const deliveries = await Promise.allSettled([
            ...(protocolMessage ? [protocolMessage.delivery] : []),
            resultMessage.delivery,
          ]);
          logger.info("Entrega da consulta de contatos processada.", {
            protocol: job.protocol,
            protocolDelivered: protocolMessage ? deliveries[0].status === "fulfilled" : undefined,
            resultDelivered: deliveries.at(-1).status === "fulfilled",
            phonesFound: phones.length,
          });
          return;
        }

        const pdfs = siapeRequest
          ? await worker.fetchSiapePdfs(job.cpf, job.protocol, config.promobank.downloadDirectory)
          : await worker.fetchInssPdfs(job.cpf, job.protocol, config.promobank.downloadDirectory);
        for (const pdf of pdfs) {
          const savedPdf = await fs.stat(pdf.filePath);
          if (!savedPdf.isFile() || savedPdf.size !== pdf.bytes.byteLength) {
            throw new Error("Um PDF salvo nao corresponde ao arquivo preparado para envio.");
          }
        }
        logger.info("PDFs confirmados no disco antes do envio.", {
          protocol: job.protocol,
          count: pdfs.length,
        });

        const deliveredPdfs = [];
        for (let index = 0; index < pdfs.length; index += 1) {
          const pdf = pdfs[index];
          const enrollment = pdf.enrollment ? ` - ${pdf.enrollment}` : "";
          const sendPdf = groupDelivery ? whatsapp.sendGroupPdfFile.bind(whatsapp) : whatsapp.sendPrivatePdfFile.bind(whatsapp);
          deliveredPdfs.push(await sendPdf(job.sourceMessage, pdf.filePath, {
            filename: path.basename(pdf.filePath),
            caption: `Extrato ${benefitName} ${index + 1}/${pdfs.length} - protocolo ${job.protocol} - ${job.cpfMasked}${enrollment}`,
          }));
        }

        const deliveries = await Promise.allSettled([
          ...(protocolMessage ? [protocolMessage.delivery] : []),
          ...deliveredPdfs.map((pdf) => pdf.delivery),
        ]);
        const protocolDelivery = protocolMessage ? deliveries.shift() : undefined;
        const pdfDeliveries = deliveries;

        if (protocolDelivery?.status === "fulfilled") {
          logger.info("Mensagem de protocolo entregue.", { protocol: job.protocol });
        } else if (protocolDelivery) {
          logger.warn("Mensagem de protocolo nao foi entregue.", {
            protocol: job.protocol,
            error: protocolDelivery.reason,
          });
        }

        for (let index = 0; index < pdfDeliveries.length; index += 1) {
          const delivery = pdfDeliveries[index];
          const pdf = pdfs[index];
          if (delivery.status === "fulfilled") {
            await fs.unlink(pdf.filePath);
            logger.info("PDF temporario removido apos entrega confirmada.", {
              protocol: job.protocol,
              document: index + 1,
              total: pdfs.length,
            });
          } else {
            logger.warn("PDF mantido no cache porque a entrega nao foi confirmada.", {
              protocol: job.protocol,
              document: index + 1,
              total: pdfs.length,
              error: delivery.reason,
              filePath: pdf.filePath,
            });
          }
        }
      } catch (error) {
        if (!groupDelivery) {
          await whatsapp.sendPrivateText(
            job.sourceMessage,
            `Protocolo ${job.protocol}: ${publicFailureMessage(error?.code)}`,
          ).catch(() => {});
        }
        throw error;
      }
    },
  });

  await worker.prepareForManualLogin();

  const shutdown = async (signal) => {
    logger.info("Encerramento solicitado.", { signal });
    queue.stopAccepting();
    await Promise.allSettled([queue.waitForIdle(), whatsapp.stop(), worker.stop()]);
    process.exit(0);
  };
  process.once("SIGINT", () => void shutdown("SIGINT"));
  process.once("SIGTERM", () => void shutdown("SIGTERM"));

  await whatsapp.run(async ({ message, deliveryMode, groupPurpose }) => {
    const groupDelivery = deliveryMode === "group";
    const text = message.body?.trim();
    const request = parseIncomingText(text);

    // This command deliberately lives in its own group scope: it shares the
    // WhatsApp connection, but never enters the Promobank/CPF queue.
    if (groupPurpose === "debt") {
      if (request.type === "debt" && request.syntax === "slash") {
        const balance = calculateDebtBalance(request);
        await whatsapp.sendGroupText(
          message,
          [
            `Saldo devedor: ${formatBrazilianCurrency(balance)}`,
            `Prestacao: ${formatBrazilianCurrency(request.installment)} | Taxa: ${request.monthlyRatePercent.toLocaleString("pt-BR")}% a.m. | Prazo: ${request.termMonths}x`,
          ].join("\n"),
        );
        return true;
      }
      if (request.type === "invalid_debt" && request.syntax === "slash") {
        await whatsapp.sendGroupText(message, "Uso: /devedor parcela taxa prazo\nExemplo: /devedor 1.000,00 1,7% 96x");
        return true;
      }
      return false;
    }
    if (deliveryMode === "private" && request.type === "debt") {
      const balance = calculateDebtBalance(request);
      await whatsapp.sendPrivateText(
        message,
        [
          `Saldo devedor: ${formatBrazilianCurrency(balance)}`,
          `Prestacao: ${formatBrazilianCurrency(request.installment)} | Taxa: ${request.monthlyRatePercent.toLocaleString("pt-BR")}% a.m. | Prazo: ${request.termMonths}x`,
        ].join("\n"),
      );
      return true;
    }
    if (deliveryMode === "private" && request.type === "invalid_debt") {
      await whatsapp.sendPrivateText(message, "Uso: devedor parcela taxa prazo\nExemplo: devedor 1.000,00 1,7% 96x");
      return true;
    }
    if (!["inss", "siape", "contacts"].includes(request.type)) return false;

    const cpf = normalizeCpf(request.cpf);
    if (!isValidCpf(cpf)) {
      if (!groupDelivery) {
        await whatsapp.sendPrivateText(message, "CPF invalido. Confira os numeros e envie novamente no grupo.");
      }
      return true;
    }

    try {
      const requesterId = message.author || message.senderId || message.from;
      const { job, duplicate } = queue.enqueue({
        requesterId,
        chatId: requesterId,
        cpf,
        requestType: request.type,
        sourceMessage: message,
        deliveryMode,
      });
      if (duplicate) {
        if (!groupDelivery) {
          await whatsapp.sendPrivateText(message, `Essa consulta ja esta em andamento. Protocolo ${job.protocol}.`);
        }
        return true;
      }
      if (!groupDelivery) {
        await whatsapp.sendPrivateText(
          message,
          `Solicitacao recebida para ${maskCpf(cpf)}. Protocolo ${job.protocol}. Posicao na fila: ${job.position}.`,
        );
      }
    } catch (error) {
      if (error instanceof QueueFullError) {
        if (!groupDelivery) {
          await whatsapp.sendPrivateText(message, "A fila esta cheia. Tente novamente em alguns minutos.");
        }
        return true;
      }
      throw error;
    }
    return true;
  });

  if (process.env.BOT_HEALTH_FILE) {
    await fs.writeFile(process.env.BOT_HEALTH_FILE, JSON.stringify({
      status: "ready",
      timestamp: new Date().toISOString(),
      whatsapp: true,
      group: true,
    }, null, 2));
  }
}

run().catch((error) => {
  if (process.env.BOT_HEALTH_FILE) {
    fs.writeFile(process.env.BOT_HEALTH_FILE, JSON.stringify({
      status: "error",
      timestamp: new Date().toISOString(),
      message: error?.message || "Falha fatal ao iniciar.",
    }, null, 2)).catch(() => {});
  }
  const logger = createLogger({ level: process.env.LOG_LEVEL || "info" });
  logger.error("Falha fatal ao iniciar.", { error });
  process.exitCode = 1;
});
