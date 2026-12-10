import { allowErrors, expect, login, logout, test, USERS } from "./helpers";

test.describe("authentication pages", () => {
  test("root redirects anonymous users to sign in, and protected routes return after sign-in", async ({ page }) => {
    await page.goto("/projects");
    await expect(page).toHaveURL(/\/login\?next=%2Fprojects/);
    await page.getByLabel("Email").fill(USERS.designer);
    await page.getByLabel("Password").fill("Elevation123");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/projects$/);
    await expect(page.getByRole("heading", { name: "Projects", level: 1 })).toBeVisible();
  });

  test("login: button stays disabled until both fields are filled, wrong password shows an error", async ({ page }) => {
    allowErrors(page, /401/);
    await page.goto("/login");
    await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
    const submit = page.getByRole("button", { name: "Sign in" });
    await expect(submit).toBeDisabled();
    await page.getByLabel("Email").fill(USERS.designer);
    await expect(submit).toBeDisabled();
    await page.getByLabel("Password").fill("wrong-password1");
    await expect(submit).toBeEnabled();
    await submit.click();
    await expect(page.getByText(/incorrect email or password/i)).toBeVisible();
    await expect(page).toHaveURL(/\/login/);
  });

  test("login links lead to registration and forgot password", async ({ page }) => {
    await page.goto("/login");
    await page.getByRole("link", { name: "Create an account" }).click();
    await expect(page.getByRole("heading", { name: "Create your studio" })).toBeVisible();
    await page.getByRole("link", { name: "Sign in" }).click();
    await page.getByRole("link", { name: "Forgot password?" }).click();
    await expect(page.getByRole("heading", { name: "Reset your password" })).toBeVisible();
  });

  test("registration validates input, registers, verifies the email and signs in", async ({ page }) => {
    await page.goto("/register");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByText("Enter your name")).toBeVisible();
    await expect(page.getByText("Enter a valid email")).toBeVisible();
    await expect(page.getByText("At least 8 characters with a letter and a number").first()).toBeVisible();

    const email = `e2e.designer.${Date.now()}@example.com`;
    await page.getByLabel("Full name").fill("Meera Iyer");
    await page.getByLabel("Work email").fill(email);
    await page.getByLabel("Company / studio").fill("Iyer Studio");
    await page.getByLabel("Password").fill("short");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByText("At least 8 characters with a letter and a number").first()).toBeVisible();
    await page.getByLabel("Password").fill("Studio2026x");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByRole("heading", { name: "Check your inbox" })).toBeVisible();

    // Development mode shows the verification link instead of sending email.
    await page.getByRole("link", { name: "open link" }).click();
    await expect(page.getByText("Email verified")).toBeVisible();

    await login(page, email, "Studio2026x");
    await expect(page.getByText("Please verify your email address")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Studio overview", level: 1 })).toBeVisible();
    await logout(page);
  });

  test("registering an existing email shows the server error", async ({ page }) => {
    allowErrors(page, /409/);
    await page.goto("/register");
    await page.getByLabel("Full name").fill("Duplicate");
    await page.getByLabel("Work email").fill(USERS.designer);
    await page.getByLabel("Password").fill("Studio2026x");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByText("An account with this email already exists")).toBeVisible();
  });

  test("forgot password → reset password → sign in with the new password", async ({ page }) => {
    allowErrors(page, /400/);
    // Use a dedicated account so other specs keep the demo password.
    const email = `e2e.reset.${Date.now()}@example.com`;
    const reg = await page.request.post("/api/auth/register", { data: { full_name: "Reset User", email, password: "Original2026" }, headers: { "X-Requested-With": "aes-web" } });
    expect(reg.ok()).toBeTruthy();

    await page.goto("/forgot-password");
    await page.getByLabel("Email").fill(email);
    await page.getByRole("button", { name: "Send reset link" }).click();
    await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
    await page.getByRole("link", { name: "open link" }).click();
    await expect(page).toHaveURL(/\/reset-password\?token=/);

    await page.getByLabel("New password").fill("Changed2026");
    await page.getByLabel("Confirm password").fill("Different2026");
    await page.getByRole("button", { name: "Save password" }).click();
    await expect(page.getByText("Passwords do not match")).toBeVisible();
    await page.getByLabel("Confirm password").fill("Changed2026");
    await page.getByRole("button", { name: "Save password" }).click();
    await expect(page.getByText("Password set")).toBeVisible();

    await login(page, email, "Changed2026");
    await logout(page);
  });

  test("reset and verify pages handle missing or invalid tokens", async ({ page }) => {
    allowErrors(page, /400/);
    await page.goto("/reset-password");
    await expect(page.getByText("Invalid link")).toBeVisible();
    await page.goto("/verify-email?token=not-a-real-token");
    await expect(page.getByText("Verification failed")).toBeVisible();
  });

  test("signing out clears the session", async ({ page }) => {
    await login(page, USERS.customer);
    await logout(page);
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/login/);
  });
});
