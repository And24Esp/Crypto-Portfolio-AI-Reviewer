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
  marketCap: number | null;
  usd24hVolume: number | null;
  usdChange7d: number | null;
  usdChange30d: number | null;
};

export type RiskAssetGroup = AssetMapping["assetGroup"];
export type StressAssumptions = Record<RiskAssetGroup, number>;

export const defaultStressAssumptions: StressAssumptions = {
  BTC: -40,
  ETH: -50,
  Stablecoins: 0,
  Altcoins: -70,
  Wrapped: -70,
  Other: -70,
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

  const riskPositions = positions.map((position) => {
    const mapping = mappings.find((item) => item.symbol === position.symbol);
    return {
      symbol: position.symbol,
      assetGroup: mapping?.assetGroup ?? "Other",
      usdValue: position.usdValue,
      marketCap: position.marketCap,
      usd24hVolume: position.usd24hVolume,
      usdChange7d: position.usdChange7d,
      usdChange30d: position.usdChange30d,
    };
  });
  const stressTest = calculateStressTest(riskPositions, defaultStressAssumptions);
  const warnings: string[] = [];
  if (largest && percentage(largest.usdValue, totalUsdValue) > 50) {
    warnings.push("Largest holding exceeds 50% of priced portfolio value");
  }
  if (topThreeShare > 50) {
    warnings.push("Top three holdings exceed 50% of priced portfolio value");
  }
  const unpricedPositionCount = positions.filter(
    (position) => position.usdValue === null,
  ).length;
  if (unpricedPositionCount > 0) {
    warnings.push(
      `${unpricedPositionCount} unpriced holding${unpricedPositionCount === 1 ? "" : "s"} excluded from risk calculations`,
    );
  }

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
    risk: {
      warnings,
      pricedPositionCount: pricedPositions.length,
      unpricedPositionCount,
      positions: riskPositions,
      stressTest,
    },
    holdingChanges,
  };
}

export function calculateStressTest(
  positions: Array<{
    assetGroup: RiskAssetGroup;
    usdValue: number | null;
  }>,
  assumptions: StressAssumptions,
) {
  for (const [group, shock] of Object.entries(assumptions)) {
    if (!Number.isFinite(shock) || shock < -100 || shock > 100) {
      throw new RangeError(`Stress shock for ${group} must be between -100 and 100`);
    }
  }

  const pricedPositions = positions.filter(
    (position): position is typeof position & { usdValue: number } =>
      position.usdValue !== null && Number.isFinite(position.usdValue),
  );
  const currentValue = pricedPositions.reduce(
    (total, position) => total + position.usdValue,
    0,
  );
  const stressedValue = pricedPositions.reduce(
    (total, position) =>
      total + position.usdValue * (1 + assumptions[position.assetGroup] / 100),
    0,
  );
  const impactUsd = stressedValue - currentValue;

  return {
    currentValue,
    stressedValue,
    impactUsd,
    impactPercentage: percentage(impactUsd, currentValue),
    assumptions,
    unpricedPositionCount: positions.length - pricedPositions.length,
  };
}
