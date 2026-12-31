/*
    Copyright (c) 2022 Alethea Katherine Flowers.
    Published under the standard MIT License.
    Full text available at: https://opensource.org/licenses/MIT
*/

const EOF = "\x04";

export class Token {
    static OPEN = Symbol("opn");
    static CLOSE = Symbol("clo");
    static ATOM = Symbol("atm");
    static NUMBER = Symbol("num");
    static STRING = Symbol("str");

    constructor(
        public type: symbol,
        public value: any = null,
        public raw?: string,
    ) {}
}

function is_digit(c: string) {
    return c >= "0" && c <= "9";
}

function is_alpha(c: string) {
    return (c >= "A" && c <= "Z") || (c >= "a" && c <= "z");
}

function is_whitespace(c: string) {
    return (
        c === EOF ||
        c === " " ||
        c === "\n" ||
        c === "\r" ||
        c === "\t" ||
        c === "|"
    );
}

function is_atom(c: string) {
    return (
        is_alpha(c) ||
        is_digit(c) ||
        [
            "_",
            "-",
            ":",
            "!",
            ".",
            "[",
            "]",
            "{",
            "}",
            "@",
            "*",
            "/",
            "&",
            "#",
            "%",
            "+",
            "=",
            "~",
            "$",
        ].includes(c)
    );
}

function error_context(input: string, index: number) {
    let start = input.slice(0, index).lastIndexOf("\n");
    if (start < 0) start = 0;
    let end = input.slice(index).indexOf("\n");
    if (end < 0) end = 20;
    return input.slice(start, index + end);
}

enum State {
    none,
    string,
    number,
    atom,
    hex,
}

// Decode network names once, including KiCad's UTF-8 byte escapes.
function decodeNetName(value: string): string {
    if (!value.includes("\\")) {
        return value;
    }

    const escapes: Record<string, string> = {
        '"': '"',
        "\\": "\\",
        a: "\x07",
        b: "\b",
        f: "\f",
        n: "\n",
        r: "\r",
        t: "\t",
        v: "\v",
    };
    // Escapes never expand the original UTF-8 byte length. Decode in place.
    const bytes = new TextEncoder().encode(value);
    let write = 0;

    for (let read = 0; read < bytes.length; read++) {
        const byte = bytes[read]!;
        if (byte !== 0x5c) {
            bytes[write++] = byte;
            continue;
        }

        const next = String.fromCharCode(bytes[read + 1] ?? 0);
        const escaped = escapes[next];
        if (escaped !== undefined) {
            bytes[write++] = escaped.charCodeAt(0);
            read++;
            continue;
        }

        const tail = String.fromCharCode(...bytes.subarray(read + 1, read + 4));
        const match = /^(?:x([0-9a-fA-F]{0,2})|([0-7]{1,3}))/.exec(tail);
        if (match) {
            const [, hex, octal] = match;
            bytes[write++] = hex !== undefined
                ? (hex ? parseInt(hex, 16) : 0x78)
                : parseInt(octal!, 8);
            read += match[0].length;
        } else {
            bytes[write++] = byte;
        }
    }

    return new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes.subarray(0, write));
}


export function* tokenize(input: string, preserveNetNames = false) {
    const open_token = new Token(Token.OPEN);
    const close_token = new Token(Token.CLOSE);
    let state: State = State.none;
    let start_idx = 0;
    let escaping = false;
    // Preserve bare network names without changing the general tokenizer.
    const bareNetName = /\([ \t\r\n]*(net|net_name)[ \t\r\n]+([^ \t\r\n()"]+)(?=[ \t\r\n)])/y;
    const legacyNetName = /[ \t\r\n]+([^ \t\r\n()"]+)(?=[ \t\r\n]*\))/y;
    const decimalNumber = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
    let netNameStart = -1;
    let netNameEnd = -1;
    let numericNetReference = false;


    for (let i = 0; i < input.length + 1; i++) {
        const c: string = i < input.length ? input[i]! : EOF;

        if (state == State.none) {
            if (i === netNameStart) {
                const value = input.substring(netNameStart, netNameEnd);
                i = netNameEnd - 1;
                if (numericNetReference) {
                    yield new Token(Token.NUMBER, parseInt(value, 10) || 0);
                    legacyNetName.lastIndex = netNameEnd;
                    const match = legacyNetName.exec(input);
                    if (match) {
                        netNameEnd = legacyNetName.lastIndex;
                        netNameStart = netNameEnd - match[1]!.length;
                        numericNetReference = false;
                    }
                } else {
                    yield new Token(Token.ATOM, value);
                }
                continue;
            } else if (c === "(") {
                if (preserveNetNames) {
                    bareNetName.lastIndex = i;
                    const match = bareNetName.exec(input);
                    if (match) {
                        netNameEnd = bareNetName.lastIndex;
                        netNameStart = netNameEnd - match[2]!.length;
                        numericNetReference = match[1] === "net" && decimalNumber.test(match[2]!);
                    }
                }
                yield open_token;
                continue;
            } else if (c === ")") {
                yield close_token;
                continue;
            } else if (c === '"') {
                state = State.string;
                start_idx = i;
                continue;
            } else if (c === "-" || c == "+" || c === "." || is_digit(c)) {
                state = State.number;
                start_idx = i;
                continue;
            } else if (is_alpha(c) || ["*", "&", "$", "/", "%"].includes(c)) {
                state = State.atom;
                start_idx = i;
                continue;
            } else if (is_whitespace(c)) {
                continue;
            } else if (c === "|") {
                continue;
            } else {
                throw new Error(
                    `Unexpected character at index ${i}: ${c}\nContext: ${error_context(
                        input,
                        i,
                    )}`,
                );
            }
        } else if (state == State.atom) {
            if (is_atom(c)) {
                continue;
            } else {
                // 遇到 ')'、空白、'('、'"' 等任意非 atom 字符时结束当前 atom，
                // 再把当前字符交回 State.none 重新处理（i-- 抵消 for 的 i++）。
                // 否则压缩写法的 (kicad_sch(version ...) 会把 '(' 吞进 atom。
                yield new Token(Token.ATOM, input.substring(start_idx, i));
                state = State.none;
                i--;
            }
        } else if (state == State.number) {
            if (c === "." || is_digit(c)) {
                continue;
            } else if (c.toLowerCase() === "x") {
                state = State.hex;
                continue;
            } else if (
                ["+", "-", "a", "b", "c", "d", "e", "f"].includes(
                    c.toLowerCase(),
                )
            ) {
                state = State.atom;
                continue;
            } else if (is_atom(c)) {
                state = State.atom;
                continue;
            } else if (c === ")" || is_whitespace(c)) {
                yield new Token(
                    Token.NUMBER,
                    parseFloat(input.substring(start_idx, i)),
                );
                state = State.none;
                if (c === ")") {
                    yield close_token;
                }
                continue;
            } else {
                // 数字后紧跟 '(' 或 '"' 等非 atom 字符：结束当前数字，
                // 回退一位让 State.none 重新处理该字符，而不是抛 numeric 错误。
                yield new Token(
                    Token.NUMBER,
                    parseFloat(input.substring(start_idx, i)),
                );
                state = State.none;
                i--;
                continue;
            }
        } else if (state == State.hex) {
            if (
                is_digit(c) ||
                ["a", "b", "c", "d", "e", "f", "_"].includes(c.toLowerCase())
            ) {
                continue;
            } else if (c === ")" || is_whitespace(c)) {
                const hexstr = input.substring(start_idx, i).replace("_", "");
                yield new Token(Token.NUMBER, Number.parseInt(hexstr, 16));
                state = State.none;
                if (c === ")") {
                    yield close_token;
                }
                continue;
            } else if (is_atom(c)) {
                state = State.atom;
                continue;
            } else {
                // 十六进制数后紧跟 '(' 或 '"' 等：同样结束当前数字并重新处理该字符。
                const hexstr = input.substring(start_idx, i).replace("_", "");
                yield new Token(Token.NUMBER, Number.parseInt(hexstr, 16));
                state = State.none;
                i--;
                continue;
            }
        } else if (state == State.string) {
            if (!escaping && c === '"') {
                const raw = input.substring((start_idx ?? 0) + 1, i);
                yield new Token(
                    Token.STRING,
                    raw
                        .replaceAll("\\n", "\n")
                        .replaceAll("\\\\", "\\")
                        .replaceAll("\\\"", "\""),
                    preserveNetNames ? raw : undefined,
                );
                state = State.none;
                escaping = false;
                continue;
            } else if (!escaping && c === "\\") {
                escaping = true;
                continue;
            } else {
                escaping = false;
                continue;
            }
        } else {
            throw new Error(
                `Unknown tokenizer state ${state}\nContext: ${error_context(
                    input,
                    i,
                )}`,
            );
        }
    }
}

export type List = (string | number | List)[];

function* listify_tokens(
    tokens: Generator<Token>,
    preserveNetNames: boolean,
): Generator<List[number]> {
    let token;
    let it;
    let tag: string | undefined;
    let position = 0;

    while (true) {
        it = tokens.next();
        token = it.value;

        switch (token?.type) {
            case Token.ATOM:
            case Token.STRING:
            case Token.NUMBER:
                if (position === 0 && typeof token.value === "string") {
                    tag = token.value;
                }
                const isNetName =
                    (tag === "net" &&
                        (position === 2 || (position === 1 && token.type === Token.STRING))) ||
                    (tag === "net_name" && position === 1);
                if (preserveNetNames && isNetName && token.type === Token.STRING && token.raw !== undefined) {
                    yield decodeNetName(token.raw);
                } else {
                    yield token.value;
                }
                break;
            case Token.OPEN:
                yield Array.from(listify_tokens(tokens, preserveNetNames));
                break;
            case Token.CLOSE:
            case undefined:
                return;
        }
        position++;
    }
}

export function listify(src: string, preserveNetNames = false): List {
    const tokens = tokenize(src, preserveNetNames);
    return Array.from(listify_tokens(tokens, preserveNetNames));
}
