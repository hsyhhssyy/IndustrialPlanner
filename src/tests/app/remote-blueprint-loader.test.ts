// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  checkRemoteBlueprintJsonSafety,
  decodeRemoteNativeBlueprint,
  fetchRemoteBlueprintJson,
  importedBlueprintNeedsMigration,
  loadRemoteBlueprintForImport,
  REMOTE_BLUEPRINT_MAX_BYTES,
  resolveRemoteBlueprintUrl,
} from "@/app/blueprint";
import { BLUEPRINT_SCHEMA_VERSION } from "@/domain/document/blueprint-document";
import { createRegistryContract } from "@/registry";
import { MAX_BLUEPRINT_ENTITIES } from "@/shared/blueprints/blueprint-input-limits";
import akeSitePreview from "../fixtures/blueprints/ake-site-preview.json";

const nativeSource = readFileSync("public/blueprints/getting-started-tutorial.json", "utf8");

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("remote-blueprint-loader", () => {
  it("validates URLs, permits https and loopback http, preserves query signatures, and rejects unsafe inputs", () => {
    const signedHttps = "https://cdn.example.com/blueprints/test.json?token=a+b%2B1&sig=xyz%3D%3D";
    expect(resolveRemoteBlueprintUrl(signedHttps)).toBe(signedHttps);

    expect(resolveRemoteBlueprintUrl("http://localhost:8080/bp.json?x=a+b")).toBe("http://localhost:8080/bp.json?x=a+b");
    expect(resolveRemoteBlueprintUrl("http://127.0.0.1:4173/bp.json")).toBe("http://127.0.0.1:4173/bp.json");
    expect(resolveRemoteBlueprintUrl("http://[::1]:4173/bp.json")).toBe("http://[::1]:4173/bp.json");
    expect(resolveRemoteBlueprintUrl("./a.json?sig=a+b", "https://planner.example/viewer/")).toBe(
      "https://planner.example/viewer/a.json?sig=a+b",
    );

    const invalidUrls = [
      "",
      "   ",
      "http://example.com/bp.json",
      "https://user:secret@example.com/bp.json",
      "https://example.com/bp.json#fragment",
      "javascript:alert(1)",
      "data:application/json,{}",
      "file:///etc/passwd",
      "https://example.com/\nbp.json",
    ];

    for (const raw of invalidUrls) {
      expect(() => resolveRemoteBlueprintUrl(raw)).toThrow(
        expect.objectContaining({ code: "INVALID_PARAMETER" }),
      );
    }
  });

  it("enforces streaming byte limit, HTTP errors, JSON safety checks, AbortSignal, and timeouts", async () => {
    const registry = createRegistryContract();
    const fetcher = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetcher);

    fetcher.mockResolvedValueOnce(new Response("missing", { status: 404 }));
    await expect(loadRemoteBlueprintForImport("https://cdn.example/404.json", registry)).rejects.toMatchObject({
      code: "HTTP_ERROR",
    });

    fetcher.mockResolvedValueOnce(new Response("{not-json"));
    await expect(loadRemoteBlueprintForImport("https://cdn.example/bad.json", registry)).rejects.toMatchObject({
      code: "INVALID_JSON",
    });

    fetcher.mockResolvedValueOnce(new Response(new Uint8Array(REMOTE_BLUEPRINT_MAX_BYTES + 1)));
    await expect(loadRemoteBlueprintForImport("https://cdn.example/huge.json", registry)).rejects.toMatchObject({
      code: "BLUEPRINT_TOO_LARGE",
    });

    fetcher.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await expect(loadRemoteBlueprintForImport("https://cdn.example/cors.json", registry)).rejects.toMatchObject({
      code: "LOAD_FAILED",
    });

    const protoObject = JSON.parse('{"__proto__":{"polluted":true}}') as unknown;
    expect(() => checkRemoteBlueprintJsonSafety(protoObject)).toThrow(
      expect.objectContaining({ code: "INVALID_BLUEPRINT" }),
    );
    expect(() => checkRemoteBlueprintJsonSafety({ constructor: {} })).toThrow(
      expect.objectContaining({ code: "INVALID_BLUEPRINT" }),
    );
    expect(() => checkRemoteBlueprintJsonSafety({ prototype: {} })).toThrow(
      expect.objectContaining({ code: "INVALID_BLUEPRINT" }),
    );
    expect(() => checkRemoteBlueprintJsonSafety({ x: Number.POSITIVE_INFINITY })).toThrow(
      expect.objectContaining({ code: "INVALID_BLUEPRINT" }),
    );

    let deep: Record<string, unknown> = { leaf: 1 };
    for (let i = 0; i < 66; i += 1) {
      deep = { child: deep };
    }
    expect(() => checkRemoteBlueprintJsonSafety(deep)).toThrow(
      expect.objectContaining({ code: "INVALID_BLUEPRINT" }),
    );

    const aborted = new AbortController();
    aborted.abort();
    await expect(
      fetchRemoteBlueprintJson("https://cdn.example/aborted.json", aborted.signal),
    ).rejects.toMatchObject({ name: "AbortError" });

    vi.useFakeTimers();
    fetcher.mockImplementationOnce((_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener(
        "abort",
        () => reject(init.signal?.reason ?? new DOMException("Aborted", "AbortError")),
        { once: true },
      );
    }));
    const pendingTimeout = loadRemoteBlueprintForImport("https://cdn.example/slow.json", registry, {
      timeoutMs: 1200,
    });
    const assertion = expect(pendingTimeout).rejects.toMatchObject({ code: "TIMEOUT" });
    await vi.advanceTimersByTimeAsync(1200);
    await assertion;
  });

  it("imports latest native blueprints, migrates older native & v2 blueprints, converts akeblueprint/1, and rejects invalid versions/references", async () => {
    const registry = createRegistryContract();
    const native = JSON.parse(nativeSource) as Record<string, unknown>;
    const olderNative = {
      ...native,
      schemaVersion: Math.max(1, BLUEPRINT_SCHEMA_VERSION - 1),
    };
    const v2Legacy = {
      schema: "industrial-planner-blueprint",
      name: "远程 v2 蓝图",
      description: "v2 迁移验证",
      createdAt: "2026-05-11T00:00:00.000Z",
      baseId: "wuling_protocol_core",
      devices: [{
        typeId: "belt_straight_1x1",
        rotation: 0,
        origin: { x: 5, y: 7 },
      }],
    };
    const officialExchange = {
      format: "akeblueprint/1",
      blueprint_name: "官方交换文件",
      blue_print_data: {
        name: "官方交换文件",
        bp_size: { x_len: 1, z_len: 1 },
        nodes: [{
          template_id: "log_conditioner",
          node_id: 1,
          transform: {
            position: {},
            direction: {},
            interactive_param: { position: { x: 0.5, z: 0.5 }, rotation: {} },
          },
          coms: [],
        }],
      },
      share_code: "",
    };

    const files: Record<string, unknown> = {
      "native.json": native,
      "older-native.json": olderNative,
      "v2-legacy.json": v2Legacy,
      "official.json": officialExchange,
      "ake-site.json": akeSitePreview,
      "future.json": { ...native, schemaVersion: BLUEPRINT_SCHEMA_VERSION + 1 },
      "unknown-base.json": { ...native, baseId: "unknown_base_id" },
      "unknown-entity.json": {
        ...native,
        entities: {
          e1: {
            id: "e1",
            definitionId: "non_existent_device",
            position: { x: 0, y: 0 },
            rotation: 0,
            config: {},
            tags: [],
          },
        },
        entityOrder: ["e1"],
        slotLinks: [],
      },
    };

    const fetcher = vi.fn<typeof fetch>((url) => {
      const parsed = new URL(String(url));
      const filename = parsed.pathname.split("/").at(-1)!;
      if (Object.hasOwn(files, filename)) {
        return Promise.resolve(new Response(JSON.stringify(files[filename])));
      }
      return Promise.resolve(new Response(null, { status: 404 }));
    });
    vi.stubGlobal("fetch", fetcher);

    const importedNative = await loadRemoteBlueprintForImport(
      "https://cdn.example/native.json?sig=a+b",
      registry,
    );
    expect(fetcher).toHaveBeenCalledWith(
      "https://cdn.example/native.json?sig=a+b",
      expect.objectContaining({ credentials: "omit", mode: "cors" }),
    );
    expect(importedNative.schemaVersion).toBe(BLUEPRINT_SCHEMA_VERSION);
    expect(importedNative.blueprintId).not.toBe(native.blueprintId);
    expect(importedBlueprintNeedsMigration(importedNative)).toBe(false);

    const importedOlderNative = await loadRemoteBlueprintForImport("https://cdn.example/older-native.json", registry);
    expect(importedOlderNative.schemaVersion).toBe(BLUEPRINT_SCHEMA_VERSION);
    expect(importedBlueprintNeedsMigration(importedOlderNative)).toBe(true);

    const importedV2 = await loadRemoteBlueprintForImport("https://cdn.example/v2-legacy.json", registry);
    expect(importedV2.name).toBe("远程 v2 蓝图");
    expect(importedV2.baseId).toBe("wuling_protocol_core");
    expect(importedBlueprintNeedsMigration(importedV2)).toBe(true);

    const importedOfficial = await loadRemoteBlueprintForImport("https://cdn.example/official.json", registry);
    expect(importedOfficial.name).toBe("官方交换文件");
    expect(importedOfficial.baseId).toBe("draft_box");
    expect(importedBlueprintNeedsMigration(importedOfficial)).toBe(false);

    const importedAkeSite = await loadRemoteBlueprintForImport("https://cdn.example/ake-site.json", registry);
    expect(importedAkeSite.name).toBe(akeSitePreview.blueprint.name);
    expect(importedBlueprintNeedsMigration(importedAkeSite)).toBe(false);

    await expect(loadRemoteBlueprintForImport("https://cdn.example/future.json", registry)).rejects.toMatchObject({
      code: "UNSUPPORTED_VERSION",
    });
    expect(() => decodeRemoteNativeBlueprint(files["future.json"])).toThrow(
      expect.objectContaining({ code: "UNSUPPORTED_VERSION" }),
    );

    await expect(loadRemoteBlueprintForImport("https://cdn.example/unknown-base.json", registry)).rejects.toMatchObject({
      code: "INVALID_BLUEPRINT",
    });
    await expect(loadRemoteBlueprintForImport("https://cdn.example/unknown-entity.json", registry)).rejects.toMatchObject({
      code: "INVALID_BLUEPRINT",
    });

    const tooManyEntities: Record<string, unknown> = {};
    const tooManyOrder: string[] = [];
    for (let i = 0; i <= MAX_BLUEPRINT_ENTITIES; i += 1) {
      const id = `e-${i}`;
      tooManyOrder.push(id);
      tooManyEntities[id] = {
        id,
        definitionId: "belt_straight_1x1",
        position: { x: 0, y: 0 },
        rotation: 0,
        config: {},
        tags: [],
      };
    }
    files["too-many.json"] = {
      ...native,
      entities: tooManyEntities,
      entityOrder: tooManyOrder,
      slotLinks: [],
    };
    await expect(loadRemoteBlueprintForImport("https://cdn.example/too-many.json", registry)).rejects.toMatchObject({
      code: "BLUEPRINT_TOO_LARGE",
    });
  });
});
