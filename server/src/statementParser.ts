import { PDFParse } from "pdf-parse";

export type StatementHolding = {
  symbol: string;
  quantity: string;
  quantityChange: string;
  beginningUsdValue: string;
  periodUsdChange: string;
};

export type StatementSnapshot = {
  reportPeriod: {
    start: string;
    end: string;
  };
  reportDate: string;
  currency: "USD";
  openingValue: string;
  periodChange: string;
  closingValue: string;
  wallets: {
    funding: string;
    spotAndMargin: string;
    futures: string;
    options: string;
    earn: string;
    stock: string;
    alpha: string;
  };
  holdings: StatementHolding[];
};

const decimalPattern = "[+-]?\\d+(?:,\\d{3})*(?:\\.\\d+)?";

function parseUsd(text: string, label: string): string {
  const match = text.match(new RegExp(`${label}:?\\s*(${decimalPattern})\\s*USD`, "i"));
  if (!match) {
    throw new Error(`Missing ${label}`);
  }
  return normalizeNumber(match[1]);
}

function normalizeNumber(value: string): string {
  return value.replace(/,/g, "").replace(/^-0(?:\.0+)?$/, "0");
}

function parseDate(value: string): string {
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid date: ${value}`);
  }
  return date.toISOString().slice(0, 10);
}

export function parseStatementText(text: string): StatementSnapshot {
  const periodMatch = text.match(
    /Report Period\s*(?:\r?\n)?([A-Za-z]+ \d{1,2}, \d{4})\s*-\s*([A-Za-z]+ \d{1,2}, \d{4})/i,
  );
  const reportDateMatch = text.match(/Report Date\s*\r?\n(\d{4}\/\d{1,2}\/\d{1,2})/i);

  if (!periodMatch || !reportDateMatch) {
    throw new Error("PDF is missing its report period or report date");
  }

  const openingValue = parseUsd(text, "Your opening total account value");
  const periodChange = parseUsd(text, "Change value");
  const closingValue = parseUsd(text, "Total Account Value \\(Net of Debt\\)");

  const walletNames = [
    "funding",
    "spotAndMargin",
    "futures",
    "options",
    "earn",
    "stock",
    "alpha",
  ] as const;
  const walletLabels: Record<(typeof walletNames)[number], string> = {
    funding: "Funding",
    spotAndMargin: "Spot & Margin",
    futures: "Futures",
    options: "Options",
    earn: "Earn",
    stock: "Stock",
    alpha: "Alpha",
  };

  const wallets = {} as StatementSnapshot["wallets"];
  for (const wallet of walletNames) {
    const match = text.match(
      new RegExp(`${walletLabels[wallet]}\\s*\\r?\\n(${decimalPattern})\\s*USD`, "i"),
    );
    wallets[wallet] = match ? normalizeNumber(match[1]) : "0";
  }

  const holdings: StatementHolding[] = [];
  const holdingSection = text.split(/Asset Allocation Your Consolidated Top 10 Assets/i)[1];
  if (!holdingSection) {
    throw new Error("PDF is missing consolidated holdings");
  }

  const holdingPattern = new RegExp(
    `^([A-Z][A-Z0-9]{1,11})\\r?\\n[^\\r\\n]*?\\s(${decimalPattern})\\s+(${decimalPattern})\\s*/\\s*([+-]?${decimalPattern})\\s+\\$${decimalPattern}\\s+\\$(${decimalPattern})\\s*/\\s*\\$${decimalPattern}\\s+\\$${decimalPattern}\\s+\\$(${decimalPattern})\\s*/\\s*\\$(${decimalPattern})`,
    "gm",
  );

  for (const match of holdingSection.matchAll(holdingPattern)) {
    const [, symbol, quantity, , quantityChange, , beginningValue, periodChange] = match;
    holdings.push({
      symbol,
      quantity: normalizeNumber(quantity),
      quantityChange: normalizeNumber(quantityChange),
      beginningUsdValue: normalizeNumber(beginningValue),
      periodUsdChange: normalizeNumber(periodChange),
    });
  }

  if (holdings.length === 0) {
    throw new Error("PDF contains no parseable consolidated holdings");
  }

  return {
    reportPeriod: {
      start: parseDate(new Date(periodMatch[1]).toISOString().slice(0, 10)),
      end: parseDate(new Date(periodMatch[2]).toISOString().slice(0, 10)),
    },
    reportDate: parseDate(reportDateMatch[1].replaceAll("/", "-")),
    currency: "USD",
    openingValue,
    periodChange,
    closingValue,
    wallets,
    holdings: holdings.filter(
      (holding, index, all) =>
        all.findIndex((candidate) => candidate.symbol === holding.symbol) === index,
    ),
  };
}

export async function parseStatementPdf(buffer: Buffer): Promise<StatementSnapshot> {
  const parser = new PDFParse({ data: buffer });
  try {
    const result = await parser.getText();
    return parseStatementText(result.text);
  } finally {
    await parser.destroy();
  }
}
