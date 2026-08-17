import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { query } from "./db.js";

const server = new Server(
  {
    name: "smart-retail-mcp",
    version: "1.0.0",
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

// 1. DEFINIMOS LAS HERRAMIENTAS (El "Menú" para la IA)
server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: "get_current_stock",
        description:
          "Obtiene los niveles actuales de inventario de todos los productos y los tiempos de entrega del proveedor.",
        inputSchema: { type: "object", properties: {} },
      },
      {
        name: "get_sales_velocity",
        description:
          "Calcula el promedio de ventas diarias de los productos en los últimos X días. Útil para predecir cuándo se agotará el stock.",
        inputSchema: {
          type: "object",
          properties: {
            days: {
              type: "number",
              description: "Número de días hacia atrás para analizar (ej. 7, 15, 30)",
            },
          },
          required: ["days"],
        },
      },
      {
        name: "create_ai_recommendation",
        description:
          "Crea una alerta de reabastecimiento en la base de datos cuando detectas que el stock se agotará antes de que el proveedor pueda entregar.",
        inputSchema: {
          type: "object",
          properties: {
            product_id: { type: "string", description: "El UUID del producto" },
            recommended_order_qty: { type: "number", description: "Cantidad sugerida a comprar" },
            reason: {
              type: "string",
              description: "Explicación lógica de por qué se necesita esta compra",
            },
          },
          required: ["product_id", "recommended_order_qty", "reason"],
        },
      },
    ],
  };
});

// 2. IMPLEMENTAMOS LA LÓGICA (Lo que pasa cuando la IA llama a la herramienta)
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  try {
    if (request.params.name === "get_current_stock") {
      const stock = await query(`
        SELECT p.id, p.name, p.current_stock, p.min_safety_stock, s.lead_time_days
        FROM products p
        JOIN suppliers s ON p.supplier_id = s.id
      `);
      return { content: [{ type: "text", text: JSON.stringify(stock, null, 2) }] };
    }

    if (request.params.name === "get_sales_velocity") {
      const rawDays = request.params.arguments?.days as number;
      // El modelo a veces no envía "days". Aplicamos un valor por defecto razonable.
      const days =
        typeof rawDays === "number" && Number.isFinite(rawDays) && rawDays > 0
          ? Math.floor(rawDays)
          : 30;
      const velocity = await query(
        `
        SELECT
            p.id as product_id,
            p.name,
            p.current_stock,
            s.lead_time_days,
            COALESCE(SUM(fi.quantity), 0) as total_sold_in_period,
            ROUND(COALESCE(SUM(fi.quantity), 0)::numeric / NULLIF($1::int, 0), 2) as daily_sales_velocity
        FROM products p
        JOIN suppliers s ON p.supplier_id = s.id
        LEFT JOIN (
            SELECT si.product_id, si.quantity
            FROM sale_items si
            JOIN sales sa ON si.sale_id = sa.id
            WHERE sa.sale_date >= CURRENT_DATE - ($1::int * INTERVAL '1 day')
        ) fi ON fi.product_id = p.id
        GROUP BY p.id, p.name, p.current_stock, s.lead_time_days
      `,
        [days]
      );

      return { content: [{ type: "text", text: JSON.stringify(velocity, null, 2) }] };
    }

    if (request.params.name === "create_ai_recommendation") {
      const args = request.params.arguments as {
        product_id?: unknown;
        recommended_order_qty?: unknown;
        reason?: unknown;
      };
      const product_id = args?.product_id;
      const recommended_order_qty = args?.recommended_order_qty;
      const reason = args?.reason;

      // El modelo a veces ejecuta la herramienta sin completar todos los argumentos.
      // Validamos explícitamente y devolvemos un error claro para que lo corrija.
      if (!product_id || typeof product_id !== "string") {
        return {
          content: [
            {
              type: "text",
              text: "Error: falta el argumento obligatorio 'product_id' (UUID del producto). Vuelve a llamar la herramienta con un product_id válido.",
            },
          ],
          isError: true,
        };
      }
      if (recommended_order_qty === undefined || recommended_order_qty === null) {
        return {
          content: [
            {
              type: "text",
              text: "Error: falta el argumento obligatorio 'recommended_order_qty' (número de unidades a comprar). Vuelve a llamar la herramienta con una cantidad válida.",
            },
          ],
          isError: true,
        };
      }
      if (!reason || typeof reason !== "string") {
        return {
          content: [
            {
              type: "text",
              text: "Error: falta el argumento obligatorio 'reason' (explicación de la compra). Vuelve a llamar la herramienta con una razón válida.",
            },
          ],
          isError: true,
        };
      }

      const result = await query(
        `
        INSERT INTO ai_recommendations (product_id, recommended_order_qty, reason)
        VALUES ($1, $2, $3) RETURNING *;
      `,
        [product_id, recommended_order_qty, reason]
      );

      return {
        content: [
          {
            type: "text",
            text: `Recomendación creada con éxito: ${JSON.stringify(result[0])}`,
          },
        ],
      };
    }

    throw new Error("Tool no encontrada");
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      content: [{ type: "text", text: `Error ejecutando ${request.params.name}: ${message}` }],
      isError: true,
    };
  }
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Smart Retail MCP Server ejecutándose con herramientas predictivas...");
}

main().catch(console.error);
