// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { AuthenticatorSetup } from "./authenticator-setup";

afterEach(cleanup);

function setup(overrides: Partial<React.ComponentProps<typeof AuthenticatorSetup>> = {}) {
  const onSubmit = vi.fn();
  render(
    <AuthenticatorSetup
      secret="JBSWY3DPEHPK3PXP"
      otpauthUrl="otpauth://totp/HRMS:deepa?secret=JBSWY3DPEHPK3PXP"
      error={null}
      pending={false}
      submitLabel="Turn on"
      onSubmit={onSubmit}
      {...overrides}
    />,
  );
  return { onSubmit, user: userEvent.setup() };
}

describe("AuthenticatorSetup", () => {
  it("shows the setup key and a link that opens the authenticator app", () => {
    setup();
    expect(screen.getByTestId("mfa-secret").textContent).toBe("JBSWY3DPEHPK3PXP");
    expect(screen.getByRole("link", { name: /Open in an authenticator app/ }).getAttribute("href")).toBe("otpauth://totp/HRMS:deepa?secret=JBSWY3DPEHPK3PXP");
  });

  it("sends the typed code", async () => {
    const { onSubmit, user } = setup();
    await user.type(screen.getByLabelText(/6-digit code/), "123456");
    await user.click(screen.getByRole("button", { name: "Turn on" }));
    expect(onSubmit).toHaveBeenCalledWith("123456");
  });

  it("shows Checking and disables the button while pending", () => {
    setup({ pending: true });
    expect((screen.getByRole("button", { name: "Checking…" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows the API's sentence for a wrong code", () => {
    setup({ error: new ApiError(400, ["That code is not right."]) });
    expect(screen.getByText("That code is not right.")).toBeTruthy();
  });
});
