export function getRegionalWarehouseItemCapacity(regionTag: string): number | null {
  switch (regionTag) {
    case "四号谷地":
      return 80_000;
    case "武陵":
      return 90_000;
    default:
      return null;
  }
}
