import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = relative => readFile(path.join(root, relative), "utf8").then(text => text.replace(/\r\n/g, "\n"));
const recorder = await read("examples/Learning05_Logger/Core/Src/main.c");
// Keep the board's real clock/peripheral setup identical to the verified recorder.
function section(start, end) {
  const from = recorder.indexOf(start), to = end ? recorder.indexOf(end, from) : recorder.length;
  if (from < 0 || to <= from) throw new Error("Starter board source boundary missing: " + start);
  return recorder.slice(from, to);
}
const boardHeader = `#ifndef ALICESIM_BOARD_H
#define ALICESIM_BOARD_H
#include "main.h"
#include "alicesim_ssd1306.h"
extern UART_HandleTypeDef huart2;
extern AliceSIM_SSD1306 oled;
void Board_Init(void);
uint32_t Board_ReadPair(uint16_t *a, uint16_t *b);
#endif
`;
const boardSource = `/* Shared setup from the 72 MHz recorder; application logic is in main.c. */
#include "board.h"
ADC_HandleTypeDef hadc1, hadc2;
I2C_HandleTypeDef hi2c1;
TIM_HandleTypeDef htim1;
UART_HandleTypeDef huart2;
AliceSIM_SSD1306 oled;
${section("static void MX_GPIO_Init", "/* 先读到局部变量")}
${section("static uint32_t ReadPair", "static void AddSample").replace("static uint32_t ReadPair", "uint32_t Board_ReadPair")}
void Board_Init(void)
{
  HAL_Init();
  SystemClock_Config();
  MX_GPIO_Init();
  MX_ADC1_Init();
  MX_ADC2_Init();
  MX_I2C1_Init();
  MX_TIM1_Init();
  MX_USART2_UART_Init();
  if (HAL_ADCEx_Calibration_Start(&hadc1) != HAL_OK) Error_Handler();
  if (HAL_ADCEx_Calibration_Start(&hadc2) != HAL_OK) Error_Handler();
  if (AliceSIM_SSD1306_Init(&oled, &hi2c1, 0x3CU, 100U) != HAL_OK) Error_Handler();
}
${section("void SystemClock_Config(void)\n{")}`;
const lessons = {
  readme: await read("assets/starter-board/README.md"),
  gpio: {
    "Core/Src/main.c": await read("examples/Learning01_GPIO/Core/Src/main.c"),
    "Core/Inc/main.h": await read("examples/Learning01_GPIO/Core/Inc/main.h")
  },
  adc: {
    "Core/Src/main.c": await read("assets/starter-board/adc-main.c"),
    "Core/Src/board.c": boardSource,
    "Core/Inc/board.h": boardHeader
  },
  guides: {
    "Lessons/01_GPIO.md": "# 开关与双灯\n\n选择新建项目中的“01 开关与双灯”。SW_RUN 闭合亮绿灯，断开亮红灯。串口仅在开关变化时输出。OLED、ADC、蜂鸣器留给后面的练习。\n\n先找到 HAL_GPIO_ReadPin，再看两个 HAL_GPIO_WritePin。试着交换两灯的逻辑，或者增加一个闪灯状态。\n",
    "Lessons/02_ADC.md": "# 双路电压表\n\n选择新建项目中的“02 双路电压表”。默认输入 A=1.1 V、B=2.2 V，屏幕和串口显示 1100.0 / 2200.0 mV。双击模拟源可改电压；关闭 SW_RUN 后显示 READY、亮红灯并停止采集和串口发送。\n\nmain.c 是应用逻辑，board.c 是 72 MHz 时钟和外设初始化。读懂 Board_ReadPair 的返回状态与指针，再试着增加最大值、最小值。这个例程不做滤波或 PWM 报警。\n",
    "Lessons/03_Recorder.md": await read("examples/Learning05_Logger/README.md")
  }
};
const destination = path.join(root, "assets/starter-board/lessons.json");
const content = JSON.stringify(lessons, null, 2) + "\n";
if (process.argv.includes("--check")) {
  if (await readFile(destination, "utf8") !== content) throw new Error("Run node scripts/build-starter-board.mjs to refresh the board lessons.");
} else {
  await writeFile(destination, content, "utf8");
  console.log("Starter board lessons ready.");
}
