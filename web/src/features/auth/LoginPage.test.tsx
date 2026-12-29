import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { MemoryRouter, Route, Routes } from "react-router";
import { describe, expect, it } from "vitest";
import { getAccessToken } from "../../api/client";
import { server } from "../../test/server";
import { LoginPage } from "./AuthPages";
import { AuthProvider } from "./AuthProvider";

function renderLogin() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/login"]}>
        <AuthProvider>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/chat" element={<div>Chat home</div>} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("LoginPage", () => {
  it("submits credentials, stores the token and navigates to chat", async () => {
    let body: unknown;
    server.use(
      http.post("*/api/auth/refresh", () => HttpResponse.json({ detail: "No session" }, { status: 401 })),
      http.post("*/api/auth/login", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ access_token: "tok-123", token_type: "bearer", expires_in: 900 });
      }),
    );
    renderLogin();
    const user = userEvent.setup();
    await user.type(screen.getByTestId("login-email"), "demo@footnote.dev");
    await user.type(screen.getByTestId("login-password"), "demo-password-1");
    await user.click(screen.getByTestId("login-submit"));
    expect(await screen.findByText("Chat home")).toBeInTheDocument();
    expect(body).toEqual({ email: "demo@footnote.dev", password: "demo-password-1" });
    expect(getAccessToken()).toBe("tok-123");
  });

  it("shows the server error on bad credentials", async () => {
    server.use(
      http.post("*/api/auth/refresh", () => HttpResponse.json({ detail: "No session" }, { status: 401 })),
      http.post("*/api/auth/login", () => HttpResponse.json({ detail: "Invalid email or password" }, { status: 401 })),
    );
    renderLogin();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Use" }));
    await user.click(screen.getByTestId("login-submit"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid email or password");
    expect(screen.getByTestId("login-email")).toBeInTheDocument();
  });
});
