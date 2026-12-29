import { describe, it, expect } from "vitest"
import { PORT_MAX, PORT_MIN, isValidPort, parsePort, portOr, portRangeMessage } from "../src/shared/ports"

describe("parsePort", () => {
    it("accepts the range's ends and the defaults", () => {
        expect(parsePort(String(PORT_MIN))).toBe(1024)
        expect(parsePort(String(PORT_MAX))).toBe(65535)
        expect(parsePort("7420")).toBe(7420)
        expect(parsePort(" 8787 ")).toBe(8787)
    })

    // The two values Settings actually saved: 99999 (no max on the field) and
    // 0 (an emptied field through Number("")).
    it("refuses 99999, an empty field and 0", () => {
        expect(parsePort("99999")).toBeNull()
        expect(parsePort("")).toBeNull()
        expect(parsePort("   ")).toBeNull()
        expect(parsePort("0")).toBeNull()
    })

    it("refuses just outside the range", () => {
        expect(parsePort("1023")).toBeNull()
        expect(parsePort("65536")).toBeNull()
    })

    it("refuses anything that is not plain digits", () => {
        for (const t of ["8080.5", "8e3", "-8080", "0x1f90", "80 80", "abc", "123456"]) {
            expect(parsePort(t)).toBeNull()
        }
    })
})

describe("isValidPort / portOr", () => {
    it("judges stored values, including non-numbers", () => {
        expect(isValidPort(7420)).toBe(true)
        expect(isValidPort(0)).toBe(false)
        expect(isValidPort(99999)).toBe(false)
        expect(isValidPort(8080.5)).toBe(false)
        expect(isValidPort("7420")).toBe(false)
        expect(isValidPort(undefined)).toBe(false)
        expect(isValidPort(NaN)).toBe(false)
    })

    it("falls back for a bad stored port and keeps a good one", () => {
        expect(portOr(0, 7420)).toBe(7420)
        expect(portOr(99999, 8787)).toBe(8787)
        expect(portOr(undefined, 7420)).toBe(7420)
        expect(portOr(9000, 7420)).toBe(9000)
    })

    it("names the refused value and the range", () => {
        expect(portRangeMessage(0)).toBe("Port 0 is outside 1024-65535.")
    })
})
