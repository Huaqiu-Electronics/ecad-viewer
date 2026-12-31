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

    describe("紧凑写法：atom/数字后紧跟 ( 或 \"（回归：make.py 压缩生成的 LockA.kicad_sch）", () => {
        it("atom 后紧跟 ( 时不会把 ( 吞进 atom", () => {
            expect(listify("(kicad_sch(version 20231120))")).toEqual([
                ["kicad_sch", ["version", 20231120]],
            ]);
        });

        it("atom 后紧跟 ( 的嵌套符号仍保持单根单顶层表达式", () => {
            expect(
                listify(
                    '(kicad_sch(version 20231120)(generator "lock")(lib_symbols(symbol "Lock:U1")))',
                ),
            ).toEqual([
                [
                    "kicad_sch",
                    ["version", 20231120],
                    ["generator", "lock"],
                    ["lib_symbols", ["symbol", "Lock:U1"]],
                ],
            ]);
        });

        it("atom 后紧跟字符串也能正确拆分为两个 token", () => {
            expect(listify('(generator"lock")')).toEqual([["generator", "lock"]]);
            expect(listify('(a"b" "c")')).toEqual([["a", "b", "c"]]);
        });

        it("数字后紧跟 ( 时结束数字并重新处理 (，不再抛 expected numeric", () => {
            expect(listify("(at 1(2))")).toEqual([["at", 1, [2]]]);
        });

        it("数字后紧跟字符串时不再抛 expected numeric", () => {
            expect(listify('(a 1.5"x")')).toEqual([["a", 1.5, "x"]]);
        });

        it("十六进制数后紧跟 ( 时不再抛 expected hexadecimal", () => {
            expect(listify("(a 0x10(2))")).toEqual([["a", 16, [2]]]);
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

    it("仅在 PCB 网络名称位置使用新的反转义规则", () => {
        const src = String.raw`(gr_text "A\\nB")`;
        const net = String.raw`"A\\nB"`;
        expect(listify(src, true)).toEqual(listify(src));
        expect(listify(`(net 1 ${net})`, true)).toEqual([["net", 1, "A\\nB"]]);
        expect(listify(`(net ${net})`, true)).toEqual([["net", "A\\nB"]]);
        expect(listify(`(net_name ${net})`, true)).toEqual([["net_name", "A\\nB"]]);
    });

    it("只在旧式网络名称位置保留特殊字符及数字原文", () => {
        expect(listify("(net 1 /A|B)", true)).toEqual([["net", 1, "/A|B"]]);
        expect(listify("(net 2 001)", true)).toEqual([["net", 2, "001"]]);
        expect(listify("(net_name 中文)", true)).toEqual([["net_name", "中文"]]);
        expect(listify("(net 1)", true)).toEqual([["net", 1]]);
        expect(listify("(a|b)", true)).toEqual(listify("(a|b)"));
        expect(listify("(a +12)", true)).toEqual(listify("(a +12)"));
        expect(listify('(gr_text "(net 1 /A|B)")', true)).toEqual(
            listify('(gr_text "(net 1 /A|B)")'),
        );
        expect(() => listify("(a 中文)", true)).toThrow();
        expect(() => listify("(a 10µ)", true)).toThrow();
    });

    it("仅在 PCB net 引用位置区分符号名与数字编号", () => {
        expect(listify("(net 0x10)", true)).toEqual([["net", "0x10"]]);
        expect(listify("(net 中文)", true)).toEqual([["net", "中文"]]);
        expect(listify("(net ~EN)", true)).toEqual([["net", "~EN"]]);
        expect(listify("(net /A|B)", true)).toEqual([["net", "/A|B"]]);
        expect(listify("( net _EN )", true)).toEqual([["net", "_EN"]]);
        expect(listify("(net 16)", true)).toEqual([["net", 16]]);
        expect(listify("(net +16)", true)).toEqual([["net", 16]]);
        expect(listify("(net 1e2)", true)).toEqual([["net", 1]]);
        expect(listify("(net 16.5)", true)).toEqual([["net", 16]]);

        expect(listify('(net "16")', true)).toEqual([["net", "16"]]);
        expect(listify("(net 1 001)", true)).toEqual([["net", 1, "001"]]);
        expect(listify("(a 0x10)", true)).toEqual(listify("(a 0x10)"));
        expect(listify("(a /A|B)", true)).toEqual(listify("(a /A|B)"));
        expect(() => listify("(a ~EN)", true)).toThrow();
    });

    it("单参数与双参数网络使用相同的十进制编号解析规则", () => {
        for (const [reference, code] of [["1e2", 1], ["16.5", 16], ["+16", 16], [".5", 0], ["-1e2", -1]] as const) {
            expect(listify(`(net ${reference})`, true)).toEqual([["net", code]]);
            expect(listify(`(net ${reference} "GND")`, true)).toEqual([["net", code, "GND"]]);
            expect(listify(`(net ${reference} GND)`, true)).toEqual([["net", code, "GND"]]);
            expect(listify(`(net ${reference} 001)`, true)).toEqual([["net", code, "001"]]);
        }
        expect(listify('(net "1e2")', true)).toEqual([["net", "1e2"]]);
        expect(listify("(net 0x10)", true)).toEqual([["net", "0x10"]]);
        expect(listify("(net 1e2 /A|B)", true)).toEqual([["net", 1, "/A|B"]]);
        expect(listify("(a 1e2)", true)).toEqual(listify("(a 1e2)"));
        expect(listify("(a 16.5)", true)).toEqual(listify("(a 16.5)"));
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
