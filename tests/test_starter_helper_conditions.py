"""A helper invocation inside a condition is not its function definition."""
from pathlib import Path
import unittest

from hal_model import build_hal_model


class HelperConditionTests(unittest.TestCase):
    def test_helper_defined_after_the_caller_or_in_another_file(self):
        caller = """
uint32_t ReadPair(uint16_t *a, uint16_t *b);
int main(void) {
  uint16_t a = 0, b = 0;
  if (ReadPair(&a, &b)) {
    HAL_GPIO_WritePin(GPIOB, GPIO_PIN_12, GPIO_PIN_SET);
  }
  while (1) { HAL_Delay(10); }
}
"""
        helper = """
uint32_t ReadPair(uint16_t *a, uint16_t *b) {
  *a = 1365; *b = 2730;
  return 1U;
}
"""
        for split in (False, True):
            with self.subTest(split=split):
                files = [(Path("Core/Src/main.c"), caller + ("" if split else helper))]
                if split:
                    files.append((Path("Core/Src/board.c"), helper))
                model = build_hal_model(files)
                self.assertEqual([d for d in model["diagnostics"] if d["severity"] == "error"], [])
                branch = next(op for op in model["program"]["operations"] if op["op"] == "if")
                condition = branch["condition"]
                self.assertEqual(condition["function"], "ReadPair")
                self.assertEqual(condition["operations"][-1]["op"], "return")
                self.assertEqual(condition["operations"][-1]["value"], {"kind": "literal", "value": 1})
                self.assertEqual(condition["bindingCount"], 2)

    def test_gnu_declaration_attributes_still_resolve(self):
        model = build_hal_model([(Path("main.c"), """
int answer(int x) __attribute__((noinline)) { return x + 1; }
int main(void) { int value = answer(2); while (1) { HAL_Delay(value); } }
""")])
        self.assertEqual([d for d in model["diagnostics"] if d["severity"] == "error"], [])

    def test_oled_status_checks_use_the_same_transport_model_as_assignments(self):
        model = build_hal_model([(Path("main.c"), """
I2C_HandleTypeDef hi2c1;
AliceSIM_SSD1306 oled;
int main(void) {
  hi2c1.Instance = I2C1;
  if (AliceSIM_SSD1306_Init(&oled, &hi2c1, 0x3C, 100) != HAL_OK) Error_Handler();
  while (1) {
    if (AliceSIM_SSD1306_Update(&oled) != HAL_OK) Error_Handler();
    HAL_Delay(100);
  }
}
void Error_Handler(void) { while (1) {} }
""")])
        self.assertEqual([d for d in model["diagnostics"] if d["severity"] == "error"], [])
        branch = next(op for op in model["program"]["operations"] if op["op"] == "if")
        call = branch["condition"]["left"]
        self.assertEqual(call["kind"], "halCall")
        self.assertEqual(call["operation"]["op"], "aliceOledInit")
        self.assertEqual(call["returnKind"], "status")


if __name__ == "__main__":
    unittest.main()
