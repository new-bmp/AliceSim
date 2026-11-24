"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.resolve(__dirname, "..");

function factory() {
  const context = { window: {}, fetch: async url => ({ ok: true, json: async () => JSON.parse(fs.readFileSync(path.join(root, url), "utf8")) }) };
  vm.runInNewContext(fs.readFileSync(path.join(root, "starter-project.js"), "utf8"), context);
  return context.window.AliceStarterProject;
}

test("default board ships real firmware, configured peripherals and tutorial sources", async () => {
  const project = await factory().create();
  assert.equal(project.project.name, "AliceSIM_Lab");
  assert.equal(project.currentFile, "Core/Src/main.c");
  assert.equal(project.files[project.currentFile], fs.readFileSync(path.join(root, "examples/Learning05_Logger/Core/Src/main.c"), "utf8").replace(/\r\n/g, "\n"));
  assert.equal(project.circuit.components.length, 15);
  const ids = new Set(project.circuit.components.map(component => component.id));
  for (const wire of project.circuit.wires) {
    assert.ok(ids.has(wire.from.componentId));
    assert.ok(ids.has(wire.to.componentId));
  }
  assert.match(project.ioc.content, /RCC.SYSCLKFreq_VALUE=72000000/);
  assert.equal(project.pageState.envelope.mode, "envelope");
  assert.ok(project.files["README.md"].includes("同一块板，三个例程"));
  assert.equal(Object.keys(project.files).filter(file => file.endsWith(".ioc")).length, 1);
  assert.equal(Object.keys(project.files).filter(file => file.endsWith(".alice-sch.json")).length, 1);
});

test("same-board lessons use the same wiring and isolate their source files", async () => {
  const api = factory();
  const recorder = await api.create();
  const gpio = await api.create("gpio", "Buttons");
  const adc = await api.create("adc", "VoltMeter");
  assert.deepEqual(gpio.circuit, recorder.circuit);
  assert.deepEqual(adc.circuit, recorder.circuit);
  assert.match(gpio.files["Core/Src/main.c"], /previous_switch_state/);
  assert.match(gpio.files["Core/Inc/main.h"], /GREEN_LED_Pin GPIO_PIN_12/);
  assert.match(adc.files["Core/Src/main.c"], /Board_ReadPair/);
  assert.match(adc.files["Core/Src/board.c"], /RCC_PLL_MUL9/);
  assert.equal(adc.pageState.envelope.mode, "infinite");
  assert.equal(recorder.files["Core/Src/board.c"], undefined);
  gpio.circuit.components[0].x = -999;
  assert.notEqual((await api.create()).circuit.components[0].x, -999);
});

test("empty project removes all lesson parts and stale source/config files", async () => {
  const project = await factory().create("empty", "Blank");
  assert.equal(project.circuit.components.length, 3);
  assert.equal(project.pageState.envelope.lanes.length, 0);
  assert.equal(project.files["Core/Src/board.c"], undefined);
  assert.ok(project.files["Core/Src/system_stm32f1xx.c"]);
  assert.match(project.files["Core/Src/main.c"], /HAL_Delay\(1U\)/);
  assert.doesNotMatch(project.ioc.content, /ADC|TIM1|I2C/);
  assert.equal(project.circuitPath, "Blank.alice-sch.json");
});
