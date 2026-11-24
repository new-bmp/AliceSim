(function () {
  "use strict";
  const templates = Object.freeze([
    { id: "recorder", name: "03 综合实验板 · 滤波记录与报警", description: "双路 ADC、OLED 历史曲线、独立红绿灯、开关、PWM 蜂鸣器和串口。8 秒循环输入，运行即可观察变化。" },
    { id: "gpio", name: "01 同板练习 · 开关与双灯", description: "从 PA1 输入与两个独立 GPIO 输出开始，串口报告开关变化。其余板载外设暂不使用。" },
    { id: "adc", name: "02 同板练习 · 双路电压表", description: "双路采样、OLED 显示一位小数 mV、串口输出。输入默认 1.1 V / 2.2 V，可双击模拟源修改。" },
    { id: "empty", name: "空白 STM32 工程", description: "只保留 MCU、电源、地和基础代码，供自己搭建电路。" }
  ].map(Object.freeze));
  let resources;
  async function loadResources() {
    if (!resources) {
      resources = Promise.all([
        "./tutorials/projects/Learning05_Logger.alice.json",
        "./assets/starter-board/lessons.json"
      ].map(async url => {
        const response = await fetch(url);
        if (!response.ok) throw new Error("无法加载综合实验板（HTTP " + response.status + "）");
        return response.json();
      })).catch(error => { resources = null; throw error; });
    }
    return resources;
  }
  async function create(templateId = "recorder", name = "AliceSIM_Lab", mcu = "STM32F103C8T6") {
    if (!templates.some(template => template.id === templateId)) throw new Error("未知工程模板");
    const [base, lessons] = await loadResources();
    const project = JSON.parse(JSON.stringify(base));
    const oldName = project.project.name;
    name = String(name).trim().replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").slice(0, 64) || "AliceSIM_Lab";
    project.project = { name, mcu: templateId === "empty" ? mcu : "STM32F103C8T6" };
    delete project.savedAt;
    delete project.storage;
    project.learning = null;
    delete project.files[oldName + ".alice-sch.json"];
    delete project.files[oldName + ".ioc"];
    project.circuitPath = name + ".alice-sch.json";
    project.workspace.iocPath = name + ".ioc";
    project.ioc.path = name + ".ioc";
    project.ioc.content = project.ioc.content.replace(/ProjectManager\.ProjectName=[^\r\n]*/, "ProjectManager.ProjectName=" + name);
    project.files[project.ioc.path] = project.ioc.content;
    project.files["README.md"] = lessons.readme;
    Object.assign(project.files, lessons.guides, lessons[templateId] || {});
    // Fit on the actual viewport, including phones and narrow desktop panels.
    project.circuit.view = { zoom: 1, panX: 0, panY: 0, userView: false };
    project.pageState.layout.workbench = { active: "serial", collapsed: true, compare: false, height: 200 };
    project.pageState.powerCalculationEnabled = false;
    if (templateId !== "recorder") project.pageState.envelope = { mode: "infinite", durationMs: 8000, loop: false, lanes: [] };
    if (templateId === "empty") {
      const config = `# AliceSIM empty STM32 project\nMcu.CPN=${mcu}\nMcu.Name=${mcu.replace(/T6$/, "Tx")}\nMcu.Package=${mcu === "STM32F103RBT6" ? "LQFP64" : "LQFP48"}\nMcu.PinsNb=0\nProjectManager.ProjectName=${name}\n`;
      project.ioc.content = config;
      // Keep HAL/CMSIS and licenses for local Clang and exported projects.
      project.files = Object.fromEntries(Object.entries(project.files).filter(([file]) =>
        (file.startsWith("Drivers/") && !file.startsWith("Drivers/AliceSIM/")) ||
        file.startsWith("Core/Inc/") || file === "Core/Src/system_stm32f1xx.c"));
      project.files[project.ioc.path] = config;
      project.files["Core/Src/main.c"] = '#include "main.h"\n\nint main(void)\n{\n  HAL_Init();\n  while (1)\n  {\n    HAL_Delay(1U);\n  }\n}\n\nvoid SysTick_Handler(void) { HAL_IncTick(); }\nvoid Error_Handler(void) { __disable_irq(); while (1) {} }\n';
      project.circuit.components = project.circuit.components.filter(component => ["mcu", "power", "ground"].includes(component.id));
      const ids = new Set(project.circuit.components.map(component => component.id));
      project.circuit.wires = project.circuit.wires.filter(wire => ids.has(wire.from.componentId) && ids.has(wire.to.componentId));
      project.circuit.mcu = mcu;
      project.circuit.components.find(component => component.type === "mcu").value = mcu;
      project.pageState.workspacePage = "code";
    }
    project.files[project.circuitPath] = JSON.stringify(project.circuit, null, 2);
    return project;
  }
  window.AliceStarterProject = Object.freeze({ templates, create });
}());
