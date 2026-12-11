// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

import { AdmissionRuleInspector } from "@/app/shell/inspector/admission-rule-inspector";
import { InfiniteStorageInspector } from "@/app/shell/inspector/infinite-storage-inspector";
import { INSPECTOR_TYPE } from "@/domain/registry/types/entity-inspector";
import { lookupText } from "@/shared/i18n";

import { createAppTestWorkspace, createEditorTestHost } from "../helpers/app-test-workspace";
import { createWorldDocumentFromBlueprint, loadBlueprintFromFile } from "../simulation/blueprint-test-helpers";

it("用真实编辑器保存产物源和作弊带口的分钟配置", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const { workspace, app } = createAppTestWorkspace();
  const editor = createEditorTestHost(workspace);
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);

  try {
    await editor.internalDocuments.ready();
    const blueprint = loadBlueprintFromFile(
      "src/tests/fixtures/blueprints/simulation/cheat-minute-flow/cheat-minute-belt-quota.schema7.json",
    );
    editor.internalDocument.setSnapshot(createWorldDocumentFromBlueprint(blueprint));
    const entity = editor.document.getSnapshot().entities.source!;
    const gate = editor.document.getSnapshot().entities.admission!;
    const definition = workspace.registry.queries.findEntityDefinition(entity.definitionId)!;
    const gateDefinition = workspace.registry.queries.findEntityDefinition(gate.definitionId)!;
    const sourceDeclaration = definition.inspectors.find((value) => value.type === INSPECTOR_TYPE.infiniteStorage)!;
    const gateDeclaration = gateDefinition.inspectors.find((value) => value.type === INSPECTOR_TYPE.admissionRule)!;
    const translate = (key: string) => lookupText("zh-CN", key) ?? key;

    act(() => {
      root.render(
        <>
          <InfiniteStorageInspector
            appHost={app}
            entity={entity}
            definition={definition}
            declaration={sourceDeclaration}
            translate={translate}
          />
          <AdmissionRuleInspector
            appHost={app}
            entity={gate}
            definition={gateDefinition}
            declaration={gateDeclaration}
            runtimeStatus={null}
            translate={translate}
          />
        </>,
      );
    });

    const production = container.querySelector<HTMLInputElement>('[data-inspector-key="infinite-storage"] input[type=number]')!;
    expect(production.labels?.[0]?.textContent).toContain("每分钟产量");
    expect(production.value).toBe("119");
    expect([production.min, production.max, production.step]).toEqual(["1", "120", "1"]);
    expect(container.querySelector("[data-static-infinity]")).toBeNull();
    act(() => {
      production.value = "17";
      production.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    });
    expect(editor.document.getSnapshot().entities.source?.config["cheatSource.itemsPerMinute"]).toBe(17);

    expect(container.querySelector("[data-admission-per-minute-limit-output]")?.textContent).toBe("3/min");
    act(() => {
      container.querySelector<HTMLButtonElement>("[data-admission-rate-action='increase']")!.click();
    });
    expect(editor.document.getSnapshot().entities.admission?.config["portGroups[0].ports[0].admissionRule"])
      .toMatchObject({ itemId: "item_iron_ore", perMinuteLimit: 4 });
  } finally {
    act(() => root.unmount());
    editor.dispose();
    app.dispose();
    container.remove();
    vi.unstubAllGlobals();
  }
});
