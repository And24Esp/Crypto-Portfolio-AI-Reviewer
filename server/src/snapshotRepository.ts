import { createHash } from "node:crypto";
import type { Database } from "./database";
import type { StatementSnapshot } from "./statementParser";

export type ImportResult = {
  snapshotId: number;
  action: "created" | "updated";
  period: StatementSnapshot["reportPeriod"];
  holdingsImported: number;
  badRows: string[];
};

function isDecimal(value: string): boolean {
  return /^[+-]?\d+(?:\.\d+)?$/.test(value);
}

export function validateSnapshot(snapshot: StatementSnapshot): string[] {
  const badRows: string[] = [];
  for (const holding of snapshot.holdings) {
    if (!/^[A-Z][A-Z0-9]{1,11}$/.test(holding.symbol)) {
      badRows.push(`Invalid symbol: ${holding.symbol}`);
    }
    for (const [field, value] of Object.entries(holding).filter(
      ([key]) => key !== "symbol" && key !== "wallet",
    )) {
      if (!isDecimal(value)) {
        badRows.push(`Invalid ${field} for ${holding.symbol}: ${value}`);
      }
    }
  }
  return badRows;
}

export function importSnapshot(database: Database, snapshot: StatementSnapshot): ImportResult {
  const badRows = validateSnapshot(snapshot);
  const validHoldings = snapshot.holdings.filter(
    (holding) =>
      /^[A-Z][A-Z0-9]{1,11}$/.test(holding.symbol) &&
      isDecimal(holding.quantity) &&
      isDecimal(holding.quantityChange) &&
      isDecimal(holding.beginningUsdValue) &&
      isDecimal(holding.periodUsdChange),
  );

  const normalizedHash = createHash("sha256")
    .update(JSON.stringify(snapshot))
    .digest("hex");
  const importedAt = new Date().toISOString();

  const transaction = database.transaction(() => {
    const existing = database.prepare(
      "SELECT id FROM snapshot WHERE report_start = ? AND report_end = ?",
    ).get(snapshot.reportPeriod.start, snapshot.reportPeriod.end) as { id: number } | undefined;

    let snapshotId: number;
    let action: "created" | "updated";

    if (existing) {
      snapshotId = existing.id;
      action = "updated";
      database.prepare(`
        UPDATE snapshot SET
          report_date = ?, currency = ?, opening_value = ?, period_change = ?, closing_value = ?,
          funding_value = ?, spot_margin_value = ?, futures_value = ?, options_value = ?,
          earn_value = ?, stock_value = ?, alpha_value = ?, imported_at = ?
        WHERE id = ?
      `).run(
        snapshot.reportDate,
        snapshot.currency,
        snapshot.openingValue,
        snapshot.periodChange,
        snapshot.closingValue,
        snapshot.wallets.funding,
        snapshot.wallets.spotAndMargin,
        snapshot.wallets.futures,
        snapshot.wallets.options,
        snapshot.wallets.earn,
        snapshot.wallets.stock,
        snapshot.wallets.alpha,
        importedAt,
        snapshotId,
      );
      database.prepare("DELETE FROM holding WHERE snapshot_id = ?").run(snapshotId);
    } else {
      const result = database.prepare(`
        INSERT INTO snapshot (
          report_start, report_end, report_date, currency, opening_value, period_change, closing_value,
          funding_value, spot_margin_value, futures_value, options_value, earn_value,
          stock_value, alpha_value, imported_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        snapshot.reportPeriod.start,
        snapshot.reportPeriod.end,
        snapshot.reportDate,
        snapshot.currency,
        snapshot.openingValue,
        snapshot.periodChange,
        snapshot.closingValue,
        snapshot.wallets.funding,
        snapshot.wallets.spotAndMargin,
        snapshot.wallets.futures,
        snapshot.wallets.options,
        snapshot.wallets.earn,
        snapshot.wallets.stock,
        snapshot.wallets.alpha,
        importedAt,
      );
      snapshotId = Number(result.lastInsertRowid);
      action = "created";
    }

    const insertHolding = database.prepare(`
      INSERT INTO holding (
        snapshot_id, symbol, wallet, quantity, quantity_change, beginning_usd_value, period_usd_change
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    for (const holding of validHoldings) {
      insertHolding.run(
        snapshotId,
        holding.symbol,
        holding.wallet ?? "Unknown",
        holding.quantity,
        holding.quantityChange,
        holding.beginningUsdValue,
        holding.periodUsdChange,
      );
    }

    database.prepare(`
      INSERT INTO import_history (
        snapshot_id, normalized_hash, result, bad_rows, imported_at
      ) VALUES (?, ?, ?, ?, ?)
    `).run(
      snapshotId,
      normalizedHash,
      action,
      JSON.stringify(badRows),
      importedAt,
    );

    return { snapshotId, action };
  });

  const result = transaction();
  return {
    ...result,
    period: snapshot.reportPeriod,
    holdingsImported: validHoldings.length,
    badRows,
  };
}

export function listSnapshots(database: Database) {
  return database.prepare(`
    SELECT id, report_start, report_end, report_date, currency, opening_value,
      period_change, closing_value, imported_at
    FROM snapshot
    ORDER BY report_end DESC, id DESC
  `).all();
}

export function getSnapshot(database: Database, id: number): unknown | null {
  const snapshot = database.prepare(`
    SELECT id, report_start, report_end, report_date, currency, opening_value,
      period_change, closing_value, funding_value, spot_margin_value, futures_value,
      options_value, earn_value, stock_value, alpha_value, imported_at
    FROM snapshot
    WHERE id = ?
  `).get(id) as
    | {
        id: number;
        report_start: string;
        report_end: string;
        report_date: string;
        currency: string;
        opening_value: string;
        period_change: string;
        closing_value: string;
        funding_value: string;
        spot_margin_value: string;
        futures_value: string;
        options_value: string;
        earn_value: string;
        stock_value: string;
        alpha_value: string;
        imported_at: string;
      }
    | undefined;

  if (!snapshot) return null;

  const holdings = database.prepare(`
    SELECT symbol, wallet, quantity, quantity_change AS quantityChange,
      beginning_usd_value AS beginningUsdValue, period_usd_change AS periodUsdChange
    FROM holding
    WHERE snapshot_id = ?
    ORDER BY id
  `).all(id);

  return {
    id: snapshot.id,
    reportPeriod: { start: snapshot.report_start, end: snapshot.report_end },
    reportDate: snapshot.report_date,
    currency: snapshot.currency,
    openingValue: snapshot.opening_value,
    periodChange: snapshot.period_change,
    closingValue: snapshot.closing_value,
    wallets: {
      funding: snapshot.funding_value,
      spotAndMargin: snapshot.spot_margin_value,
      futures: snapshot.futures_value,
      options: snapshot.options_value,
      earn: snapshot.earn_value,
      stock: snapshot.stock_value,
      alpha: snapshot.alpha_value,
    },
    holdings,
    importedAt: snapshot.imported_at,
  };
}
