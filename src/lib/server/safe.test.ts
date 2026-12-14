import { afterEach, describe, expect, it } from "vitest";
import { safeMessage } from "./safe";

describe("safeMessage", () => {
  afterEach(() => {
    delete process.env.DATA_GO_KR_SERVICE_KEY;
    delete process.env.VWORLD_API_KEY;
  });
  it("masks raw and encoded keys", () => {
    process.env.DATA_GO_KR_SERVICE_KEY = "abc+def/==";
    process.env.VWORLD_API_KEY = "VW-KEY-1";
    const m = safeMessage(new Error(`bad abc+def/== and ${encodeURIComponent("abc+def/==")} VW-KEY-1`));
    expect(m).toBe("bad *** and *** ***");
  });
});
