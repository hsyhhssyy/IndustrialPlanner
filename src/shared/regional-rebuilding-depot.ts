export const REBUILDING_SUPPLY_PORT_DEFINITION_ID = "wonder_supply_port_1";
export const REBUILDING_SUPPLY_PORT_STORAGE_GROUP_ID = "item_storage";

export const WULING_REBUILDING_DEPOT = {
  regionTag: "武陵",
  itemCapacity: 8_000,
  periodSeconds: 10,
  recipe: {
    inputs: [
      { itemId: "item_copper_xiranite_ming", amount: 5 },
      { itemId: "item_copper_xiranite_hui", amount: 5 },
      { itemId: "item_copper_bright_cube", amount: 10 },
    ],
    outputs: [],
  },
} as const;
