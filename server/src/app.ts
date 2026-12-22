import express from "express";
import cors from "cors";
import type { NextFunction, Request, Response } from "express";
import { env } from "./lib/env";
import authRoutes from "./routes/auth.routes";
import userRoutes from "./routes/users.routes";
import leadRoutes from "./routes/leads.routes";
import analyticsRoutes from "./routes/analytics.routes";
import chatRoutes from "./routes/chat.routes";
import externalClientRoutes from "./routes/external-clients.routes";
import carrierRoutes from "./routes/carriers.routes";
import expenseRoutes from "./routes/expenses.routes";
import bonusRoutes from "./routes/bonuses.routes";
import topPerformersRoutes from "./routes/top-performers.routes";
import payrollRoutes from "./routes/payroll.routes";
import callReviewRoutes from "./routes/call-reviews.routes";
import ipWhitelistRoutes from "./routes/ip-whitelist.routes";
import notificationRoutes from "./routes/notifications.routes";
import interviewRoutes from "./routes/interviews.routes";
import { emitDataChanged } from "./realtime/chat-gateway";
import { reportError } from "./lib/rollbar";

const app = express();

// See the comment on env.trustProxy — unset by default, so req.ip is the raw socket address
// and X-Forwarded-For is ignored. Only meaningful once a real reverse proxy sits in front.
if (env.trustProxy) {
  const numeric = Number(env.trustProxy);
  app.set("trust proxy", env.trustProxy === "true" ? true : env.trustProxy === "false" ? false : Number.isNaN(numeric) ? env.trustProxy : numeric);
}

app.use(cors({ origin: env.clientOrigin, credentials: true }));
app.use(express.json());

// Any successful write anywhere in the API nudges every connected portal to refetch, so no
// service has to remember to broadcast. Chat has its own message-level events; auth writes
// (login, password change) change nothing a list page shows.
app.use("/api", (req, res, next) => {
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && !/^\/(chat|auth|notifications)(\/|$)/.test(req.path)) {
    res.on("finish", () => {
      if (res.statusCode < 400) emitDataChanged();
    });
  }
  next();
});

app.get("/health", (_req, res) => res.json({ status: "ok" }));

app.use("/api/auth", authRoutes);
app.use("/api/users", userRoutes);
app.use("/api/leads", leadRoutes);
app.use("/api/admin/analytics", analyticsRoutes);
app.use("/api/chat", chatRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/external-clients", externalClientRoutes);
app.use("/api/carriers", carrierRoutes);
app.use("/api/expenses", expenseRoutes);
app.use("/api/bonuses", bonusRoutes);
app.use("/api/top-performers", topPerformersRoutes);
app.use("/api/payroll", payrollRoutes);
app.use("/api/interviews", interviewRoutes);
app.use("/api/call-reviews", callReviewRoutes);
app.use("/api/admin/whitelisted-ips", ipWhitelistRoutes);

app.use((_req, res) => {
  res.status(404).json({ error: "Not found" });
});

// Catch-all error handler — must be last and take 4 args for Express to treat it as one.
// Without this, an error passed to next() (e.g. via asyncHandler) has nowhere to go but Express's
// default HTML error page; with it we keep the API's { error } JSON contract on failure too.
app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
  console.error(err);
  // Passing req attaches the URL, method, route and req.user.id (as the Rollbar "person").
  reportError(err, req);
  res.status(500).json({ error: "Internal server error" });
});

export default app;
