import { describe, expect, it } from "vitest";
import { nextFocusMove } from "./focusTrap.js";

describe("nextFocusMove (trappola del focus delle finestre)", () => {
  it("con Tab sull'ultimo elemento il focus torna al primo", () => {
    expect(nextFocusMove(4, 3, false)).toBe("first");
  });

  it("con Maiusc+Tab sul primo elemento il focus va all'ultimo", () => {
    expect(nextFocusMove(4, 0, true)).toBe("last");
  });

  it("in mezzo lascia fare al browser, in tutti e due i versi", () => {
    expect(nextFocusMove(4, 1, false)).toBe("none");
    expect(nextFocusMove(4, 2, true)).toBe("none");
  });

  it("con il focus fuori dagli elementi (sulla finestra o sulla pagina) rientra dal bordo giusto", () => {
    expect(nextFocusMove(4, -1, false)).toBe("first");
    expect(nextFocusMove(4, -1, true)).toBe("last");
  });

  it("con un solo elemento il focus resta lì", () => {
    expect(nextFocusMove(1, 0, false)).toBe("first");
    expect(nextFocusMove(1, 0, true)).toBe("last");
  });

  it("senza elementi non decide nulla", () => {
    expect(nextFocusMove(0, -1, false)).toBe("none");
    expect(nextFocusMove(0, -1, true)).toBe("none");
  });
});
