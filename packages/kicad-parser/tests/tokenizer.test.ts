import { listify } from "../src/tokenizer";

/**
 * 断言某个值是 NaN。
 * JSON 里 NaN 会被序列化成 null，测试中也统一走这个 helper，避免误判。
 */
function expectNaN(value: unknown) {
    expect(typeof value).toBe("number");
    expect(Number.isNaN(value as number)).toBe(true);
}

/**
 * 取「第一层列表的第 2 个元素」，即 `(name value ...)` 中的 value。
 * 用于断言那些解析成 NaN 的值。
 */
function firstArg(src: string): unknown {
    const first = listify(src)[0];
    if (!Array.isArray(first)) {
        throw new Error(`expected a list, got: ${String(first)}`);
    }
    return first[1];
}

describe("tokenizer / listify", () => {
    describe("前导点小数（回归：KiCad 会写出 (radius .34)）", () => {
        it("能解析 .34 为 0.34", () => {
            expect(listify("(radius .34)")).toEqual([["radius", 0.34]]);
        });

        it("能解析真实的 KiCad circle 表达式（取自 GDSpider_Radio_Peripherals.kicad_sym）", () => {
            const src =
                "(circle (center 0 0) (radius .34) (stroke (width 0.254) (type default)) (fill (type outline)))";
            expect(listify(src)).toEqual([
                [
                    "circle",
                    ["center", 0, 0],
                    ["radius", 0.34],
                    ["stroke", ["width", 0.254], ["type", "default"]],
                    ["fill", ["type", "outline"]],
                ],
            ]);
        });

        it("不再因为首字符是 . 而抛 Unexpected character", () => {
            expect(() => listify("(radius .34)")).not.toThrow();
        });

        it("支持 .5 与负号组合 -.5", () => {
            expect(listify("(.5 -.5)")).toEqual([[0.5, -0.5]]);
        });

        it("支持正号组合 +.5", () => {
            expect(listify("(+.5)")).toEqual([[0.5]]);
        });

        it("同一表达式中多个前导点小数都能解析", () => {
            expect(listify("(a .1 .25 -.5)")).toEqual([["a", 0.1, 0.25, -0.5]]);
        });
    });

    describe("既有数字行为保持不变", () => {
        it("保留带前导零的小数", () => {
            expect(listify("(width 0.254)")).toEqual([["width", 0.254]]);
        });

        it("保留整数与负数", () => {
            expect(listify("(at 123 -4.5)")).toEqual([["at", 123, -4.5]]);
        });

        it("含字母的值仍识别为 atom（如 +3V3、1e5）", () => {
            expect(listify("(net +3V3)")).toEqual([["net", "+3V3"]]);
            expect(listify("(x 1e5)")).toEqual([["x", "1e5"]]);
        });

        it("atom 中的点不受影响（如 foot:foo.bar）", () => {
            expect(listify("(x foo.bar)")).toEqual([["x", "foo.bar"]]);
            expect(listify("(y $abc)")).toEqual([["y", "$abc"]]);
        });
    });

    describe("嵌套与结构", () => {
        it("正确解析多层嵌套列表", () => {
            expect(listify("(a (b (c 1)))")).toEqual([["a", ["b", ["c", 1]]]]);
        });

        it("忽略首尾空白", () => {
            expect(listify("  (a 1)  ")).toEqual([["a", 1]]);
        });

        it("把 | 当作空白（兼容 AD 转换文件）", () => {
            expect(listify("(a|b)")).toEqual([["a", "b"]]);
        });
    });

    describe("已知宽松行为（锁定现状，避免将来被无意修改）", () => {
        it("单独的 . 会产出 NaN（与单独的 - / + 行为一致）", () => {
            expectNaN(firstArg("(a .)"));
        });

        it("单独的 - 也会产出 NaN（既有行为，与本次改动无关）", () => {
            expectNaN(firstArg("(a -)"));
        });

        it(".abc 会退化成 atom \".abc\"（点被保留，不会丢）", () => {
            expect(listify("(x .abc)")).toEqual([["x", ".abc"]]);
        });

        it("1.2.3 会被 parseFloat 截断成 1.2（既有行为）", () => {
            expect(listify("(a 1.2.3)")).toEqual([["a", 1.2]]);
        });

        it(".0x12 会进入 hex 分支并产出 NaN", () => {
            expectNaN(firstArg("(a .0x12)"));
        });
    });
});
