import supertest from "supertest";
import { app } from "../src/app";

describe("🔬 Smoke Test - System Health Validation", () => {
  test("👉 [ROUTE 32] GET /health should return 200 OK and valid infrastructure metadata", async () => {
    const response = await supertest(app)
      .get("/health")
      .expect("Content-Type", /json/)
      .expect(200);

    expect(response.body).toHaveProperty("status", "OK");
    expect(response.body).toHaveProperty("service", "marketplace-monolith");
    expect(response.body).toHaveProperty("timestamp");

    expect(isNaN(Date.parse(response.body.timestamp))).toBe(false);
  });
});
