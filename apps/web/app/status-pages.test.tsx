// The not-found and error pages: a calm message, one way forward, and never the error's own text (hard rule 8).
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import ErrorPage from "./error";
import NotFound from "./not-found";

describe("not found", () => {
  it("says so and links to the overview", () => {
    render(<NotFound />);
    expect(screen.getByRole("heading", { name: "We couldn’t find that page" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Go to your overview" }).getAttribute("href")).toBe("/overview");
  });
});

describe("error", () => {
  it("offers Try again and a way out, and never shows the error", async () => {
    const reset = vi.fn();
    render(<ErrorPage error={new Error("Rent $1,850 for Sam failed")} reset={reset} />);
    expect(screen.getByRole("heading", { name: "Something went wrong" })).toBeTruthy();
    expect(screen.queryByText(/1,850|Sam/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(reset).toHaveBeenCalledOnce();
    expect(screen.getByRole("link", { name: "Go to your overview" }).getAttribute("href")).toBe("/overview");
  });
});
