import { describe, it, expect, vi, beforeEach } from "vitest";

const push = vi.hoisted(() => vi.fn());
vi.mock("svelte-spa-router", () => ({ push }));
const loadStatementFromPath = vi.hoisted(() => vi.fn());
vi.mock("$lib/statement/load", () => ({ loadStatementFromPath }));

import { openStatementPaths, stash, stashedCount, takeStashed, STASHED_EVENT } from "./open";

const loaded = (name: string) => ({ kind: "parsed", file: new File([], name), parsed: { name } });

describe("openStatementPaths", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    while (takeStashed()) {}
  });

  it("queues every file opened at once, in order", async () => {
    loadStatementFromPath.mockImplementation(async (path: string) => loaded(path));
    await openStatementPaths(["/a.ofx", "/b.ofx"]);
    expect(stashedCount()).toBe(2);
    expect(takeStashed()).toMatchObject({ file: { name: "/a.ofx" } });
    expect(takeStashed()).toMatchObject({ file: { name: "/b.ofx" } });
    expect(takeStashed()).toBeUndefined();
  });

  // Import may already be on screen, where navigating to it remounts nothing.
  it("tells a mounted Import screen that something arrived", async () => {
    loadStatementFromPath.mockResolvedValue(loaded("/a.ofx"));
    const heard = vi.fn();
    window.addEventListener(STASHED_EVENT, heard);
    await openStatementPaths(["/a.ofx"]);
    window.removeEventListener(STASHED_EVENT, heard);
    expect(heard).toHaveBeenCalledOnce();
    expect(push).toHaveBeenCalledWith("/import");
  });

  // Import moves on from a message when told something arrived. Told once per
  // file, it would drop the message about the first before anyone read it.
  it("tells it once however many files were opened together", async () => {
    loadStatementFromPath.mockImplementation(async (path: string) => loaded(path));
    const heard = vi.fn();
    window.addEventListener(STASHED_EVENT, heard);
    await openStatementPaths(["/a.csv", "/b.ofx"]);
    await openStatementPaths([]);
    window.removeEventListener(STASHED_EVENT, heard);
    expect(heard).toHaveBeenCalledOnce();
  });

  it("hands Import the error of a file that could not be read", async () => {
    loadStatementFromPath.mockRejectedValue(new Error("not an OFX"));
    await openStatementPaths(["/broken.ofx"]);
    expect(takeStashed()).toEqual({ error: "not an OFX" });
  });

  // Onboarding hands its dropped file over the same queue.
  it("stash_queues_and_navigates", () => {
    const item = loaded("/c.csv") as never;
    stash(item);
    expect(takeStashed()).toBe(item);
    expect(push).toHaveBeenCalledWith("/import");
  });
});
