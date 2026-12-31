/**
 * @vitest-environment jsdom
 */
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { formatDuration } from "@/components/soc/soc-utils";
import { useElapsed } from "@/components/soc/use-elapsed";

describe("formatDuration", () => {
  it("formats sub-minute, rollover, minute+, and invalid values", () => {
    expect(formatDuration(0)).toBe("0.0s");
    expect(formatDuration(7700)).toBe("7.7s");
    expect(formatDuration(59949)).toBe("59.9s");
    expect(formatDuration(59960)).toBe("1m 00s");
    expect(formatDuration(60000)).toBe("1m 00s");
    expect(formatDuration(65000)).toBe("1m 05s");
    expect(formatDuration(-1)).toBe("—");
    expect(formatDuration(Number.NaN)).toBe("—");
    expect(formatDuration(Number.POSITIVE_INFINITY)).toBe("—");
  });
});

describe("useElapsed", () => {
  let fakeNow = 1000;

  beforeEach(() => {
    fakeNow = 1000;
    vi.useFakeTimers();
    vi.spyOn(performance, "now").mockImplementation(() => fakeNow);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("tracks elapsed time from performance.now() even when timer ticks are throttled", () => {
    const { result } = renderHook(() => useElapsed());
    expect(result.current.running).toBe(false);
    expect(result.current.elapsedMs).toBe(0);

    act(() => {
      result.current.start();
    });
    expect(result.current.running).toBe(true);
    expect(result.current.elapsedMs).toBe(0);

    // Simulate a hidden tab jumping 3.5s during a single 200ms tick.
    fakeNow = 4500;
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(result.current.elapsedMs).toBe(3500);

    fakeNow = 5200;
    let finalMs = 0;
    act(() => {
      finalMs = result.current.stop();
    });
    expect(finalMs).toBe(4200);
    expect(result.current.elapsedMs).toBe(4200);
    expect(result.current.running).toBe(false);

    // Advancing time after stop must not mutate frozen value.
    fakeNow = 9999;
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(result.current.elapsedMs).toBe(4200);
  });

  it("resets on restart without creating duplicate intervals, and cleans up on unmount", () => {
    const { result, unmount } = renderHook(() => useElapsed());

    act(() => {
      result.current.start();
      fakeNow = 2500;
      result.current.start();
    });
    expect(result.current.elapsedMs).toBe(0);
    expect(vi.getTimerCount()).toBe(1);

    fakeNow = 2900;
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(result.current.elapsedMs).toBe(400);

    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
