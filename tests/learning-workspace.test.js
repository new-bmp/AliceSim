"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const core = require("../learning-core.js");
const adapter = fs.existsSync(require("node:path").join(__dirname, "../learning-workspace.js")) ? require("../learning-workspace.js") : {};

test("workspace capture reads unsaved editor, IOC and real diagnostics without building firmware", () => {
  assert.equal(typeof adapter.create, "function");
  let builds = 0;
  const env = {
    AliceLearningCore: core,
    AliceProjectWorkspace: { getState: () => ({ rootName: "demo", files: new Map([["main.c", { content: "old" }]]) }) },
    AliceEditorHost: { getCurrentFile: () => ({ path: "main.c", content: "new\ncode" }) },
    AliceIocViewer: { getRaw: () => "PA0.Signal=ADC1_IN0" },
    AliceSchematic: { getLearningSnapshot: () => ({ components: [], wires: [] }) },
    AliceLearningEvidence: { getSnapshot: () => ({ runtime: { built: false }, diagnostics: [{ text: "syntax error", severity: "error" }] }) },
    AliceHalSimulator: { build: () => builds++, getTrace: () => ({ channels: [] }) }
  };
  const context = adapter.create(env).capture();
  assert.equal(context.files.find(f => f.path === "main.c").content, "new\ncode");
  assert.ok(context.files.some(f => f.content.includes("PA0.Signal")));
  assert.equal(context.diagnostics[0].text, "syntax error");
  assert.equal(builds, 0);
});

test("annotation clipping uses visible viewport coordinates and rejects hidden targets", () => {
  assert.equal(typeof adapter.clipRect, "function");
  assert.deepEqual(adapter.clipRect({ left: 10, top: 20, width: 80, height: 100 }, { left: 0, top: 50, width: 60, height: 50 }), { left: 10, top: 50, width: 50, height: 50 });
  assert.equal(adapter.clipRect({ left: 100, top: 20, width: 20, height: 20 }, { left: 0, top: 0, width: 60, height: 50 }), null);
});

test("annotation labels avoid neighbouring labels and component bodies", () => {
  const area = { left: 250, top: 200, width: 750, height: 560 };
  const obstacles = [{ left: 550, top: 410, width: 130, height: 200 }];
  for (let i = 0; i < 8; i++) {
    const target = { left: 550 + i % 2 * 120, top: 440 + Math.floor(i / 2) * 24, width: 5, height: 5 };
    const label = adapter.placeLabel(target, { width: 230, height: 46 }, area, obstacles);
    assert.ok(label, 'Each annotation should fit in free space');
    assert.ok(label.left >= area.left && label.left + label.width <= area.left + area.width);
    assert.ok(label.top >= area.top && label.top + label.height <= area.top + area.height);
    for (const other of obstacles) assert.equal(adapter.clipRect(label, other), null);
    obstacles.push(label);
  }
});

test("covered viewport regions are excluded and a label never overflows a small area", () => {
  assert.deepEqual(adapter.visibleArea({ left: 0, top: 0, width: 1024, height: 768 }, { left: 610, top: 10, width: 405, height: 740 }), { left: 0, top: 0, width: 610, height: 768 });
  assert.equal(adapter.placeLabel({ left: 20, top: 20, width: 5, height: 5 }, { width: 200, height: 40 }, { left: 0, top: 0, width: 90, height: 100 }, []), null);
});
