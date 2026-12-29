import "dotenv/config";
import express from "express";

const host = "127.0.0.1";
const port = Number(process.env.PORT ?? 3001);
const app = express();

app.use(express.json({ limit: "1mb" }));

app.get("/api/health", (_request, response) => {
  response.json({
    status: "ok",
    service: "portfolio-compass",
  });
});

app.listen(port, host, () => {
  console.log(`Portfolio Compass server listening on http://${host}:${port}`);
});
