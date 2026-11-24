/* 同板练习 02：双路电压表。初始化在 board.c，先读懂这个主循环。 */
#include "board.h"
#include <stdio.h>

int main(void)
{
  uint16_t a = 0U, b = 0U;
  uint32_t mv10_a = 0U, mv10_b = 0U;
  char line_a[24], line_b[24], report[80];
  Board_Init();

  while (1)
  {
    AliceSIM_SSD1306_Clear(&oled);
    if (HAL_GPIO_ReadPin(GPIOA, GPIO_PIN_1) == GPIO_PIN_RESET)
    {
      if (Board_ReadPair(&a, &b))
      {
        /* 用整数保存 0.1 mV：乘法不会超过 uint32_t 范围。 */
        mv10_a = ((uint32_t)a * 33000U + 2047U) / 4095U;
        mv10_b = ((uint32_t)b * 33000U + 2047U) / 4095U;
        snprintf(line_a, sizeof(line_a), "A %lu.%lu mV",
          (unsigned long)(mv10_a / 10U), (unsigned long)(mv10_a % 10U));
        snprintf(line_b, sizeof(line_b), "B %lu.%lu mV",
          (unsigned long)(mv10_b / 10U), (unsigned long)(mv10_b % 10U));
        AliceSIM_SSD1306_DrawString(&oled, 0U, 4U, "DUAL VOLTMETER", 1U, ALICESIM_SSD1306_COLOR_WHITE);
        AliceSIM_SSD1306_DrawString(&oled, 0U, 24U, line_a, 1U, ALICESIM_SSD1306_COLOR_WHITE);
        AliceSIM_SSD1306_DrawString(&oled, 0U, 40U, line_b, 1U, ALICESIM_SSD1306_COLOR_WHITE);
        int length = snprintf(report, sizeof(report), "%lu,%lu.%lu,%lu.%lu\r\n",
          (unsigned long)HAL_GetTick(),
          (unsigned long)(mv10_a / 10U), (unsigned long)(mv10_a % 10U),
          (unsigned long)(mv10_b / 10U), (unsigned long)(mv10_b % 10U));
        if (length > 0 && length < (int)sizeof(report))
          HAL_UART_Transmit(&huart2, (uint8_t *)report, (uint16_t)length, 100U);
        HAL_GPIO_WritePin(GPIOB, GPIO_PIN_12, GPIO_PIN_SET);
        HAL_GPIO_WritePin(GPIOB, GPIO_PIN_13, GPIO_PIN_RESET);
      }
      else
      {
        AliceSIM_SSD1306_DrawString(&oled, 8U, 28U, "ADC READ ERROR", 1U, ALICESIM_SSD1306_COLOR_WHITE);
        HAL_GPIO_WritePin(GPIOB, GPIO_PIN_12, GPIO_PIN_RESET);
        HAL_GPIO_WritePin(GPIOB, GPIO_PIN_13, GPIO_PIN_SET);
      }
    }
    else
    {
      AliceSIM_SSD1306_DrawString(&oled, 34U, 28U, "READY", 2U, ALICESIM_SSD1306_COLOR_WHITE);
      HAL_GPIO_WritePin(GPIOB, GPIO_PIN_12, GPIO_PIN_RESET);
      HAL_GPIO_WritePin(GPIOB, GPIO_PIN_13, GPIO_PIN_SET);
    }
    if (AliceSIM_SSD1306_Update(&oled) != HAL_OK) Error_Handler();
    HAL_Delay(100U);
  }
}
