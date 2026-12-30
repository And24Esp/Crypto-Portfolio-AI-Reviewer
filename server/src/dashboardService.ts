import type { AssetMapping } from "./coingeckoService";

export type DashboardSnapshot = {
  id: number;
  openingValue: string;
  periodChange: string;
  closingValue: string;
  reportPeriod: { start: string; end: string };
  holdings: Array<{
    symbol: string;
    wallet: string;
    quantity: string;
    quantityChange: string;
    beginningUsdValue: string;
    periodUsdChange: string;
  }>;
};

export type DashboardPosition = {
  symbol: string;
  wallet: string;
  usdValue: number | null;
};

export type Allocation = {
  name: string;
  usdValue: number;
  percentage: number;
};

export type HoldingChange = {
  symbol: string;
  previousQuantity: string | null;
  quantity: string;
  quantityChange: number;
  statementUsdChange: number;
  wallet: string;
};

function safeNumber(value: string | number | null | undefined): number {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? number : 0;
}

function percentage(value: number, total: number): number {
  return total > 0 ? (value / total) * 100 : 0;
}

export function calculateDashboard(
  snapshot: DashboardSnapshot,
  positions: DashboardPosition[],
  mappings: AssetMapping[],
  previousSnapshot: DashboardSnapshot | null = null,
) {
  const pricedPositions = positions.filter(
    (position): position is DashboardPosition & { usdValue: number } =>
      position.usdValue !== null,
  );
  const totalUsdValue = pricedPositions.reduce(
    (total, position) => total + position.usdValue,
    0,
  );

  const allocationMap = new Map<string, number>();
  const walletMap = new Map<string, number>();
  for (const position of pricedPositions) {
    const mapping = mappings.find((item) => item.symbol === position.symbol);
    const group = mapping?.assetGroup ?? "Other";
    allocationMap.set(group, (allocationMap.get(group) ?? 0) + position.usdValue);
    walletMap.set(
      position.wallet || "Unknown",
      (walletMap.get(position.wallet || "Unknown") ?? 0) + position.usdValue,
    );
  }

  const allocation: Allocation[] = [...allocationMap.entries()]
    .map(([name, usdValue]) => ({
      name,
      usdValue,
      percentage: percentage(usdValue, totalUsdValue),
    }))
    .sort((a, b) => b.usdValue - a.usdValue);

  const walletAllocation: Allocation[] = [...walletMap.entries()]
    .map(([name, usdValue]) => ({
      name,
      usdValue,
      percentage: percentage(usdValue, totalUsdValue),
    }))
    .sort((a, b) => b.usdValue - a.usdValue);

  const rankedPositions = [...pricedPositions].sort(
    (a, b) => b.usdValue - a.usdValue,
  );
  const largest = rankedPositions[0];
  const topThreeShare = percentage(
    rankedPositions.slice(0, 3).reduce((total, position) => total + position.usdValue, 0),
    totalUsdValue,
  );
  const hhi = pricedPositions.reduce((total, position) => {
    const share = percentage(position.usdValue, totalUsdValue) / 100;
    return total + share * share;
  }, 0);

  const stablecoinValue = pricedPositions
    .filter((position) => {
      const mapping = mappings.find((item) => item.symbol === position.symbol);
      return mapping?.assetGroup === "Stablecoins";
    })
    .reduce((total, position) => total + position.usdValue, 0);

  const openingValue = safeNumber(snapshot.openingValue);
  const closingValue = safeNumber(snapshot.closingValue);
  const statementChange = closingValue - openingValue;
  const previousClosingValue = previousSnapshot
    ? safeNumber(previousSnapshot.closingValue)
    : null;
  const previousChange =
    previousClosingValue === null
      ? null
      : {
          absolute: closingValue - previousClosingValue,
          percentage: percentage(closingValue - previousClosingValue, previousClosingValue),
          previousClosingValue,
        };

  const previousBySymbol = new Map(
    (previousSnapshot?.holdings ?? []).map((holding) => [holding.symbol, holding]),
  );
  const holdingChanges: HoldingChange[] = snapshot.holdings
    .map((holding) => {
      const previous = previousBySymbol.get(holding.symbol);
      const quantity = safeNumber(holding.quantity);
      const previousQuantity = previous ? safeNumber(previous.quantity) : null;
      return {
        symbol: holding.symbol,
        previousQuantity: previous ? previous.quantity : null,
        quantity: holding.quantity,
        quantityChange: previousQuantity === null ? quantity : quantity - previousQuantity,
        statementUsdChange: safeNumber(holding.periodUsdChange),
        wallet: holding.wallet,
      };
    })
    .sort((a, b) => b.statementUsdChange - a.statementUsdChange);

  return {
    snapshotId: snapshot.id,
    reportPeriod: snapshot.reportPeriod,
    currentValue: totalUsdValue,
    statementValue: {
      opening: openingValue,
      closing: closingValue,
      change: statementChange,
      changePercentage: percentage(statementChange, openingValue),
    },
    periodChange: previousChange,
    allocation,
    walletAllocation,
    concentration: {
      hhi,
      largestHolding: largest
        ? {
            symbol: largest.symbol,
            usdValue: largest.usdValue,
            percentage: percentage(largest.usdValue, totalUsdValue),
          }
        : null,
      topThreeShare,
    },
    stablecoinShare: percentage(stablecoinValue, totalUsdValue),
    holdingChanges,
  };
}
