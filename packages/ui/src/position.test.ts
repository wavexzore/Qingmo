import { describe, expect, it } from "vitest";

import { placeMenu, placeSubmenu, placeToolbar } from "./position";

const viewport = { width: 1000, height: 700 };
const size = { width: 220, height: 180 };

describe("placeMenu", () => {
  it("opens below-right of the anchor with a 2px gap", () => {
    expect(placeMenu({ left: 100, top: 100, right: 100, bottom: 100 }, size, viewport)).toEqual({
      left: 100,
      top: 102,
      side: "bottom",
      align: "start",
    });
  });

  it("flips to the left near the right edge", () => {
    const result = placeMenu({ left: 940, top: 100, right: 940, bottom: 100 }, size, viewport);
    expect(result.left).toBe(720);
    expect(result.align).toBe("end");
  });

  it("flips above near the bottom edge", () => {
    const result = placeMenu({ left: 100, top: 620, right: 100, bottom: 620 }, size, viewport);
    expect(result.top).toBe(438);
    expect(result.side).toBe("top");
  });

  it("clamps into the viewport at both axes", () => {
    expect(placeMenu({ left: 0, top: 0, right: 0, bottom: 0 }, size, viewport)).toMatchObject({
      left: 8,
      top: 8,
    });
    expect(
      placeMenu({ left: 999, top: 699, right: 999, bottom: 699 }, size, viewport),
    ).toMatchObject({ left: 772, top: 512 });
  });

  it("keeps an unmeasured zero-size panel on screen", () => {
    expect(
      placeMenu({ left: 0, top: 0, right: 0, bottom: 0 }, { width: 0, height: 0 }, viewport),
    ).toMatchObject({ left: 8, top: 8 });
    expect(
      placeMenu(
        { left: 999, top: 699, right: 999, bottom: 699 },
        { width: 0, height: 0 },
        viewport,
      ),
    ).toMatchObject({ left: 992, top: 692 });
  });

  it("falls back to the margin for oversized panels", () => {
    expect(
      placeMenu(
        { left: 500, top: 300, right: 500, bottom: 300 },
        { width: 2000, height: 2000 },
        viewport,
      ),
    ).toMatchObject({ left: 8, top: 8 });
  });
});

describe("placeSubmenu", () => {
  it("opens to the right and flips left near the edge", () => {
    expect(
      placeSubmenu({ left: 100, top: 100, right: 320, bottom: 130 }, size, viewport).left,
    ).toBe(324);
    expect(
      placeSubmenu({ left: 900, top: 100, right: 980, bottom: 130 }, size, viewport).left,
    ).toBe(668);
  });

  it("clamps vertically", () => {
    expect(placeSubmenu({ left: 100, top: 690, right: 200, bottom: 700 }, size, viewport).top).toBe(
      512,
    );
  });
});

describe("placeToolbar", () => {
  it("sits 8px above the selection and centers the tail", () => {
    const result = placeToolbar(
      { left: 400, top: 300, right: 500, bottom: 320 },
      { width: 260, height: 40 },
      viewport,
    );
    expect(result).toMatchObject({ left: 320, top: 252, side: "top", tail: 130 });
  });

  it("flips below when the top would clip", () => {
    const result = placeToolbar(
      { left: 400, top: 10, right: 500, bottom: 30 },
      { width: 260, height: 40 },
      viewport,
    );
    expect(result.side).toBe("bottom");
    expect(result.top).toBe(38);
  });

  it("clamps horizontally and keeps the tail inside", () => {
    const left = placeToolbar(
      { left: 0, top: 300, right: 20, bottom: 320 },
      { width: 260, height: 40 },
      viewport,
    );
    expect(left.left).toBe(8);
    expect(left.tail).toBe(14);

    const right = placeToolbar(
      { left: 980, top: 300, right: 1000, bottom: 320 },
      { width: 260, height: 40 },
      viewport,
    );
    expect(right.left).toBe(732);
    expect(right.tail).toBe(246);
  });
});
