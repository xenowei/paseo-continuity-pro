import { describe, expect, it } from "vitest";
import { normalizeLocalListen } from "./native-switch";

describe("normalizeLocalListen", () => {
  it.each([
    ["0.0.0.0:6767", "127.0.0.1:6767"],
    ["[::]:6767", "[::1]:6767"],
    [" 0.0.0.0:6767 ", "127.0.0.1:6767"],
    ["127.0.0.1:6767", "127.0.0.1:6767"],
    ["[::1]:6767", "[::1]:6767"],
    ["unix:///tmp/paseo.sock", "unix:///tmp/paseo.sock"],
    ["100.64.0.1:6767", "100.64.0.1:6767"],
  ])("normalizes %j to %j", (input, expected) => {
    expect(normalizeLocalListen(input)).toBe(expected);
  });
});
