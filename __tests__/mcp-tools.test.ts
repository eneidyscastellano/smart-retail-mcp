import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import path from "path";

/**
 * Pruebas de integración para el servidor MCP.
 * 
 * REQUISITOS: 
 * - PostgreSQL corriendo con la DB configurada
 * - Haber ejecutado `npm run setup` (init + seed)
 * - Variables de entorno en .env
 * 
 * Estas pruebas levantan el servidor MCP como proceso hijo,
 * se conectan vía stdio y ejecutan las herramientas reales.
 */

let client: Client;
let transport: StdioClientTransport;

beforeAll(async () => {
  const serverPath = path.resolve(__dirname, "../src/index.ts");

  transport = new StdioClientTransport({
    command: "npx",
    args: ["tsx", serverPath],
  });

  client = new Client(
    { name: "test-client", version: "1.0.0" },
    { capabilities: {} }
  );

  await client.connect(transport);
}, 15000); // timeout más alto para arranque del servidor

afterAll(async () => {
  try {
    await client.close();
  } catch {
    // ignorar errores al cerrar
  }
});

describe("MCP Server - Listado de herramientas", () => {
  it("expone exactamente 3 herramientas", async () => {
    const tools = await client.listTools();
    expect(tools.tools).toHaveLength(3);
  });

  it("tiene la herramienta get_current_stock", async () => {
    const tools = await client.listTools();
    const names = tools.tools.map((t) => t.name);
    expect(names).toContain("get_current_stock");
  });

  it("tiene la herramienta get_sales_velocity", async () => {
    const tools = await client.listTools();
    const names = tools.tools.map((t) => t.name);
    expect(names).toContain("get_sales_velocity");
  });

  it("tiene la herramienta create_ai_recommendation", async () => {
    const tools = await client.listTools();
    const names = tools.tools.map((t) => t.name);
    expect(names).toContain("create_ai_recommendation");
  });
});

describe("MCP Server - get_current_stock", () => {
  it("retorna datos de inventario", async () => {
    const result = await client.callTool({ name: "get_current_stock" });
    expect(result.content).toBeDefined();
    expect(result.content).toHaveLength(1);

    const textContent = result.content[0];
    expect(textContent).toHaveProperty("type", "text");

    // Parsear el JSON retornado
    const data = JSON.parse((textContent as { type: string; text: string }).text);
    expect(Array.isArray(data)).toBe(true);
    expect(data.length).toBeGreaterThan(0);

    // Verificar estructura de cada producto
    const product = data[0];
    expect(product).toHaveProperty("id");
    expect(product).toHaveProperty("name");
    expect(product).toHaveProperty("current_stock");
    expect(product).toHaveProperty("min_safety_stock");
    expect(product).toHaveProperty("lead_time_days");
  });
});

describe("MCP Server - get_sales_velocity", () => {
  it("retorna velocidades de venta con días especificados", async () => {
    const result = await client.callTool({
      name: "get_sales_velocity",
      arguments: { days: 7 },
    });
    expect(result.content).toBeDefined();

    const textContent = result.content[0] as { type: string; text: string };
    const data = JSON.parse(textContent.text);
    expect(Array.isArray(data)).toBe(true);
    expect(data.length).toBeGreaterThan(0);

    const item = data[0];
    expect(item).toHaveProperty("product_id");
    expect(item).toHaveProperty("name");
    expect(item).toHaveProperty("current_stock");
    expect(item).toHaveProperty("lead_time_days");
    expect(item).toHaveProperty("total_sold_in_period");
    expect(item).toHaveProperty("daily_sales_velocity");
  });

  it("usa valor por defecto (30) si no se envía days", async () => {
    const result = await client.callTool({
      name: "get_sales_velocity",
      arguments: {},
    });
    expect(result.content).toBeDefined();
    expect(result.isError).toBeFalsy();
  });
});

describe("MCP Server - create_ai_recommendation", () => {
  it("crea una recomendación con argumentos válidos", async () => {
    const result = await client.callTool({
      name: "create_ai_recommendation",
      arguments: {
        product_id: "e0000007-0000-0000-0000-000000000007",
        recommended_order_qty: 50,
        reason: "Test de integración: verificar creación de recomendación",
      },
    });

    expect(result.isError).toBeFalsy();
    const textContent = result.content[0] as { type: string; text: string };
    expect(textContent.text).toContain("Recomendación creada");
  });

  it("retorna error si falta product_id", async () => {
    const result = await client.callTool({
      name: "create_ai_recommendation",
      arguments: {
        recommended_order_qty: 10,
        reason: "Test sin product_id",
      },
    });

    expect(result.isError).toBe(true);
    const textContent = result.content[0] as { type: string; text: string };
    expect(textContent.text).toContain("product_id");
  });

  it("retorna error si falta reason", async () => {
    const result = await client.callTool({
      name: "create_ai_recommendation",
      arguments: {
        product_id: "e0000007-0000-0000-0000-000000000007",
        recommended_order_qty: 10,
      },
    });

    expect(result.isError).toBe(true);
    const textContent = result.content[0] as { type: string; text: string };
    expect(textContent.text).toContain("reason");
  });

  it("retorna error si falta recommended_order_qty", async () => {
    const result = await client.callTool({
      name: "create_ai_recommendation",
      arguments: {
        product_id: "e0000007-0000-0000-0000-000000000007",
        reason: "Test sin qty",
      },
    });

    expect(result.isError).toBe(true);
    const textContent = result.content[0] as { type: string; text: string };
    expect(textContent.text).toContain("recommended_order_qty");
  });
});
