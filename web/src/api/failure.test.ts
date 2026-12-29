import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "./client";
import { atItsPace, describeFailure, isTransient } from "./failure";

const tooMany = () => new ApiError(429, "wait a minute", { retryAfterSeconds: 20 });

describe("a request refused for coming too fast", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("is said in plain words, and may be tried again", () => {
    const said = describeFailure(tooMany(), { write: true });
    expect(said.text).toMatch(/wait a minute/i);
    expect(said.outcomeUnknown).toBe(false);
    expect(isTransient(tooMany())).toBe(true);
  });

  it("is sent again after the wait Atria asks for, when a list is being worked through", async () => {
    const send = vi.fn().mockRejectedValueOnce(tooMany()).mockResolvedValueOnce("saved");
    const done = atItsPace(send);
    await vi.advanceTimersByTimeAsync(19_000);
    expect(send).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(done).resolves.toBe("saved");
  });

  it("is given up on in the end, and any other refusal at once", async () => {
    const always = vi.fn().mockImplementation(() => Promise.reject(tooMany()));
    const given = expect(atItsPace(always, 2)).rejects.toThrow(ApiError);
    await vi.advanceTimersByTimeAsync(120_000);
    await given;
    expect(always).toHaveBeenCalledTimes(3);

    const refused = vi.fn().mockRejectedValue(new ApiError(409, "already here"));
    await expect(atItsPace(refused)).rejects.toThrow("already here");
    expect(refused).toHaveBeenCalledTimes(1);
  });
});
