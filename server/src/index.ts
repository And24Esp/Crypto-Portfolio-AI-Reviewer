import "dotenv/config";
import express from "express";
import multer from "multer";
import { parseStatementPdf } from "./statementParser";

const host = "127.0.0.1";
const port = Number(process.env.PORT ?? 3001);
const app = express();

app.use(express.json({ limit: "1mb" }));
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter: (_request, file, callback) => {
    callback(null, file.mimetype === "application/pdf");
  },
});

app.get("/api/health", (_request, response) => {
  response.json({
    status: "ok",
    service: "portfolio-compass",
  });
});

app.post("/api/statements/preview", upload.single("statement"), async (request, response) => {
  if (!request.file) {
    response.status(400).json({ error: "A PDF statement is required" });
    return;
  }

  try {
    const snapshot = await parseStatementPdf(request.file.buffer);
    response.json(snapshot);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to parse statement";
    response.status(422).json({ error: message });
  }
});

app.listen(port, host, () => {
  console.log(`Portfolio Compass server listening on http://${host}:${port}`);
});
