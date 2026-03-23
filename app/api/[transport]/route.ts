import { createMcpHandler } from "mcp-handler";
import { z } from "zod";
import { getDb, initDb, generateId, safeJsonParse, parseContentRow } from "@/lib/db";

const LOCAL_ONLY_MSG =
  "This operation runs locally via Claude Code. Use the local MCP server for rendering and API calls.";

const handler = createMcpHandler(
  async (server) => {
    await initDb();
    const db = getDb();

    // ─── 1. publish_content ───────────────────────────────────────────
    server.tool(
      "publish_content",
      "Creates a content item in the queue",
      {
        type: z.string().describe("Content type (e.g., carousel, reel, still)"),
        style: z.string().describe("Visual style"),
        data: z
          .record(z.string(), z.any())
          .describe("Content data (slides, cta, headline, body, etc.)"),
        auto_approve: z
          .boolean()
          .optional()
          .describe("Auto-approve after build"),
      },
      async ({ type, style, data, auto_approve }) => {
        const id = generateId();
        await db.execute({
          sql: `INSERT INTO content_queue (id, type, style, data, status, auto_approve)
                VALUES (?, ?, ?, ?, 'pending', ?)`,
          args: [id, type, style || "", JSON.stringify(data || {}), auto_approve ? 1 : 0],
        });
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({ id, status: "pending", type, style }),
            },
          ],
        };
      }
    );

    // ─── 2. check_status ──────────────────────────────────────────────
    server.tool(
      "check_status",
      "Gets status of a content item or all items",
      {
        id: z.string().optional().describe("Content ID (omit for all items)"),
      },
      async ({ id }) => {
        if (id) {
          const result = await db.execute({
            sql: "SELECT * FROM content_queue WHERE id = ?",
            args: [id],
          });
          if (result.rows.length === 0) {
            return {
              content: [{ type: "text" as const, text: JSON.stringify({ error: "Not found" }) }],
            };
          }
          return {
            content: [
              {
                type: "text" as const,
                text: JSON.stringify(parseContentRow(result.rows[0] as Record<string, unknown>)),
              },
            ],
          };
        }
        const result = await db.execute(
          "SELECT * FROM content_queue ORDER BY created_at DESC LIMIT 50"
        );
        const items = result.rows.map((r) =>
          parseContentRow(r as Record<string, unknown>)
        );
        return {
          content: [{ type: "text" as const, text: JSON.stringify(items) }],
        };
      }
    );

    // ─── 3. get_deliverables ──────────────────────────────────────────
    server.tool(
      "get_deliverables",
      "Gets deliverables for a content item",
      {
        content_id: z.string().describe("Content ID"),
      },
      async ({ content_id }) => {
        const result = await db.execute({
          sql: "SELECT * FROM deliverables WHERE content_id = ? ORDER BY created_at DESC",
          args: [content_id],
        });
        const rows = result.rows.map((r) => {
          const row = r as Record<string, unknown>;
          return {
            id: row.id,
            content_id: row.content_id,
            file_path: row.file_path,
            type: row.type,
            metadata: safeJsonParse(row.metadata as string, {}),
            created_at: row.created_at,
          };
        });
        return {
          content: [{ type: "text" as const, text: JSON.stringify(rows) }],
        };
      }
    );

    // ─── 4. get_pending ───────────────────────────────────────────────
    server.tool(
      "get_pending",
      "Gets pending items from queue",
      {
        limit: z.number().optional().describe("Max items to return (default 10)"),
      },
      async ({ limit }) => {
        const result = await db.execute({
          sql: "SELECT * FROM content_queue WHERE status = 'pending' ORDER BY created_at ASC LIMIT ?",
          args: [limit || 10],
        });
        const items = result.rows.map((r) =>
          parseContentRow(r as Record<string, unknown>)
        );
        return {
          content: [{ type: "text" as const, text: JSON.stringify(items) }],
        };
      }
    );

    // ─── 5. mark_building ─────────────────────────────────────────────
    server.tool(
      "mark_building",
      "Marks item as building",
      {
        id: z.string().describe("Content ID"),
      },
      async ({ id }) => {
        const check = await db.execute({
          sql: "SELECT status FROM content_queue WHERE id = ?",
          args: [id],
        });
        if (check.rows.length === 0) {
          return {
            content: [{ type: "text" as const, text: JSON.stringify({ error: "Not found" }) }],
          };
        }
        const status = (check.rows[0] as Record<string, unknown>).status as string;
        if (status !== "pending" && status !== "revision_requested") {
          return {
            content: [
              {
                type: "text" as const,
                text: JSON.stringify({
                  error: `Cannot mark as building from status '${status}'`,
                }),
              },
            ],
          };
        }
        await db.execute({
          sql: "UPDATE content_queue SET status = 'building', updated_at = datetime('now') WHERE id = ?",
          args: [id],
        });
        return {
          content: [
            { type: "text" as const, text: JSON.stringify({ id, status: "building" }) },
          ],
        };
      }
    );

    // ─── 6. save_deliverable ──────────────────────────────────────────
    server.tool(
      "save_deliverable",
      "Saves a deliverable record",
      {
        content_id: z.string().describe("Content ID"),
        file_path: z.string().describe("Path to the deliverable file"),
        type: z.string().describe("Deliverable type (e.g., final, preview, thumbnail)"),
        metadata: z
          .record(z.string(), z.any())
          .optional()
          .describe("Additional metadata"),
      },
      async ({ content_id, file_path, type, metadata }) => {
        const delId = generateId();
        await db.execute({
          sql: `INSERT INTO deliverables (id, content_id, file_path, type, metadata)
                VALUES (?, ?, ?, ?, ?)`,
          args: [delId, content_id, file_path, type, JSON.stringify(metadata || {})],
        });
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({ id: delId, content_id, file_path, type }),
            },
          ],
        };
      }
    );

    // ─── 7. mark_complete ─────────────────────────────────────────────
    server.tool(
      "mark_complete",
      "Marks item as complete",
      {
        id: z.string().describe("Content ID"),
      },
      async ({ id }) => {
        const check = await db.execute({
          sql: "SELECT status FROM content_queue WHERE id = ?",
          args: [id],
        });
        if (check.rows.length === 0) {
          return {
            content: [{ type: "text" as const, text: JSON.stringify({ error: "Not found" }) }],
          };
        }
        const status = (check.rows[0] as Record<string, unknown>).status as string;
        if (status !== "building" && status !== "approved") {
          return {
            content: [
              {
                type: "text" as const,
                text: JSON.stringify({
                  error: `Cannot mark complete from status '${status}'`,
                }),
              },
            ],
          };
        }
        await db.execute({
          sql: "UPDATE content_queue SET status = 'complete', updated_at = datetime('now') WHERE id = ?",
          args: [id],
        });
        return {
          content: [
            { type: "text" as const, text: JSON.stringify({ id, status: "complete" }) },
          ],
        };
      }
    );

    // ─── 8. mark_draft ────────────────────────────────────────────────
    server.tool(
      "mark_draft",
      "Marks item as draft",
      {
        id: z.string().describe("Content ID"),
      },
      async ({ id }) => {
        const check = await db.execute({
          sql: "SELECT status FROM content_queue WHERE id = ?",
          args: [id],
        });
        if (check.rows.length === 0) {
          return {
            content: [{ type: "text" as const, text: JSON.stringify({ error: "Not found" }) }],
          };
        }
        await db.execute({
          sql: "UPDATE content_queue SET status = 'draft', updated_at = datetime('now') WHERE id = ?",
          args: [id],
        });
        return {
          content: [
            { type: "text" as const, text: JSON.stringify({ id, status: "draft" }) },
          ],
        };
      }
    );

    // ─── 9. mark_failed ───────────────────────────────────────────────
    server.tool(
      "mark_failed",
      "Marks item as failed",
      {
        id: z.string().describe("Content ID"),
        error: z.string().optional().describe("Error message"),
      },
      async ({ id, error }) => {
        const check = await db.execute({
          sql: "SELECT status FROM content_queue WHERE id = ?",
          args: [id],
        });
        if (check.rows.length === 0) {
          return {
            content: [{ type: "text" as const, text: JSON.stringify({ error: "Not found" }) }],
          };
        }
        await db.execute({
          sql: "UPDATE content_queue SET status = 'failed', error_message = ?, updated_at = datetime('now') WHERE id = ?",
          args: [error || null, id],
        });
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({ id, status: "failed", error_message: error || null }),
            },
          ],
        };
      }
    );

    // ─── 10. approve ──────────────────────────────────────────────────
    server.tool(
      "approve",
      "Approves a draft item",
      {
        id: z.string().describe("Content ID"),
        feedback_ids: z
          .array(z.string())
          .optional()
          .describe("Source feedback IDs"),
      },
      async ({ id, feedback_ids }) => {
        const check = await db.execute({
          sql: "SELECT status FROM content_queue WHERE id = ?",
          args: [id],
        });
        if (check.rows.length === 0) {
          return {
            content: [{ type: "text" as const, text: JSON.stringify({ error: "Not found" }) }],
          };
        }
        const status = (check.rows[0] as Record<string, unknown>).status as string;
        if (status !== "draft" && status !== "building") {
          return {
            content: [
              {
                type: "text" as const,
                text: JSON.stringify({
                  error: `Cannot approve from status '${status}'`,
                }),
              },
            ],
          };
        }
        await db.execute({
          sql: "UPDATE content_queue SET status = 'approved', updated_at = datetime('now') WHERE id = ?",
          args: [id],
        });
        await db.execute({
          sql: `INSERT INTO feedback_log (content_id, action, source_feedback_ids)
                VALUES (?, 'approved', ?)`,
          args: [id, JSON.stringify(feedback_ids || [])],
        });
        return {
          content: [
            { type: "text" as const, text: JSON.stringify({ id, status: "approved" }) },
          ],
        };
      }
    );

    // ─── 11. request_revision ─────────────────────────────────────────
    server.tool(
      "request_revision",
      "Requests revision on a draft",
      {
        id: z.string().describe("Content ID"),
        notes: z.string().describe("Revision notes"),
      },
      async ({ id, notes }) => {
        const check = await db.execute({
          sql: "SELECT status FROM content_queue WHERE id = ?",
          args: [id],
        });
        if (check.rows.length === 0) {
          return {
            content: [{ type: "text" as const, text: JSON.stringify({ error: "Not found" }) }],
          };
        }
        await db.execute({
          sql: "UPDATE content_queue SET status = 'revision_requested', updated_at = datetime('now') WHERE id = ?",
          args: [id],
        });
        await db.execute({
          sql: `INSERT INTO feedback_log (content_id, action, notes)
                VALUES (?, 'revision_requested', ?)`,
          args: [id, notes],
        });
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({ id, status: "revision_requested", notes }),
            },
          ],
        };
      }
    );

    // ─── 12. retry ────────────────────────────────────────────────────
    server.tool(
      "retry",
      "Retries a failed item",
      {
        id: z.string().describe("Content ID"),
      },
      async ({ id }) => {
        const check = await db.execute({
          sql: "SELECT status FROM content_queue WHERE id = ?",
          args: [id],
        });
        if (check.rows.length === 0) {
          return {
            content: [{ type: "text" as const, text: JSON.stringify({ error: "Not found" }) }],
          };
        }
        const status = (check.rows[0] as Record<string, unknown>).status as string;
        if (status !== "failed") {
          return {
            content: [
              {
                type: "text" as const,
                text: JSON.stringify({ error: `Cannot retry from status '${status}'` }),
              },
            ],
          };
        }
        await db.execute({
          sql: "UPDATE content_queue SET status = 'pending', error_message = NULL, updated_at = datetime('now') WHERE id = ?",
          args: [id],
        });
        return {
          content: [
            { type: "text" as const, text: JSON.stringify({ id, status: "pending" }) },
          ],
        };
      }
    );

    // ─── 13. plan_week ────────────────────────────────────────────────
    server.tool(
      "plan_week",
      "Plans content for a week",
      {
        week_of: z.string().describe("Start of week (YYYY-MM-DD)"),
        entries: z
          .array(
            z.object({
              date: z.string().describe("Date (YYYY-MM-DD)"),
              content_type: z.string().describe("Content type"),
              style: z.string().optional().describe("Visual style"),
              time_slot: z.string().optional().describe("Time slot"),
              notes: z.string().optional().describe("Notes"),
            })
          )
          .describe("Calendar entries"),
      },
      async ({ week_of, entries }) => {
        const inserted: Array<{ date: string; content_type: string }> = [];
        for (const entry of entries) {
          await db.execute({
            sql: `INSERT INTO calendar (date, content_type, style, time_slot, notes)
                  VALUES (?, ?, ?, ?, ?)`,
            args: [
              entry.date,
              entry.content_type,
              entry.style || "",
              entry.time_slot || "",
              entry.notes || "",
            ],
          });
          inserted.push({ date: entry.date, content_type: entry.content_type });
        }
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({ week_of, entries_created: inserted.length, entries: inserted }),
            },
          ],
        };
      }
    );

    // ─── 14. get_calendar ─────────────────────────────────────────────
    server.tool(
      "get_calendar",
      "Gets calendar for a date range",
      {
        start_date: z.string().describe("Start date (YYYY-MM-DD)"),
        end_date: z.string().describe("End date (YYYY-MM-DD)"),
      },
      async ({ start_date, end_date }) => {
        const result = await db.execute({
          sql: "SELECT * FROM calendar WHERE date >= ? AND date <= ? ORDER BY date ASC",
          args: [start_date, end_date],
        });
        return {
          content: [{ type: "text" as const, text: JSON.stringify(result.rows) }],
        };
      }
    );

    // ─── 15. process_queue (local-only) ───────────────────────────────
    server.tool(
      "process_queue",
      "Processes pending items (local-only operation)",
      {},
      async () => {
        const result = await db.execute(
          "SELECT status, COUNT(*) as count FROM content_queue GROUP BY status"
        );
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({
                message: LOCAL_ONLY_MSG,
                queue_summary: result.rows,
              }),
            },
          ],
        };
      }
    );

    // ─── 16. build_now (local-only) ───────────────────────────────────
    server.tool(
      "build_now",
      "Triggers build for an item (local-only operation)",
      {
        id: z.string().describe("Content ID"),
        force_final: z.boolean().optional().describe("Force final render"),
      },
      async ({ id }) => {
        const check = await db.execute({
          sql: "SELECT status FROM content_queue WHERE id = ?",
          args: [id],
        });
        if (check.rows.length === 0) {
          return {
            content: [{ type: "text" as const, text: JSON.stringify({ error: "Not found" }) }],
          };
        }
        await db.execute({
          sql: "UPDATE content_queue SET status = 'building', updated_at = datetime('now') WHERE id = ?",
          args: [id],
        });
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({ id, status: "building", message: LOCAL_ONLY_MSG }),
            },
          ],
        };
      }
    );

    // ─── 17. scrape_competitor (local-only) ───────────────────────────
    server.tool(
      "scrape_competitor",
      "Scrapes Instagram profile (local-only operation)",
      {
        handle: z.string().describe("Instagram handle"),
        post_count: z.number().optional().describe("Number of posts to scrape"),
      },
      async ({ handle }) => {
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({ handle, message: LOCAL_ONLY_MSG }),
            },
          ],
        };
      }
    );

    // ─── 18. research_topic (local-only) ──────────────────────────────
    server.tool(
      "research_topic",
      "Researches a topic (local-only operation)",
      {
        query: z.string().describe("Research query"),
        max_results: z.number().optional().describe("Max results"),
      },
      async ({ query }) => {
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({ query, message: LOCAL_ONLY_MSG }),
            },
          ],
        };
      }
    );

    // ─── 19. ingest_transcript (local-only) ───────────────────────────
    server.tool(
      "ingest_transcript",
      "Ingests a Read.AI transcript (local-only operation)",
      {
        meeting_id: z.string().optional().describe("Meeting ID"),
        latest: z.boolean().optional().describe("Get latest transcript"),
      },
      async ({ meeting_id }) => {
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({ meeting_id, message: LOCAL_ONLY_MSG }),
            },
          ],
        };
      }
    );

    // ─── 20. extract_testimonials (local-only) ────────────────────────
    server.tool(
      "extract_testimonials",
      "Extracts testimonials from transcript (local-only operation)",
      {
        meeting_id: z.string().describe("Meeting ID"),
      },
      async ({ meeting_id }) => {
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({ meeting_id, message: LOCAL_ONLY_MSG }),
            },
          ],
        };
      }
    );

    // ─── 21. mine_content_ideas (local-only) ──────────────────────────
    server.tool(
      "mine_content_ideas",
      "Mines content ideas from meetings (local-only operation)",
      {
        meeting_id: z.string().optional().describe("Meeting ID"),
        days: z.number().optional().describe("Number of days to look back"),
      },
      async ({ meeting_id }) => {
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({ meeting_id, message: LOCAL_ONLY_MSG }),
            },
          ],
        };
      }
    );

    // ─── 22. render_video (local-only) ────────────────────────────────
    server.tool(
      "render_video",
      "Renders video (local-only operation)",
      {
        id: z.string().describe("Content ID"),
      },
      async ({ id }) => {
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({ id, message: LOCAL_ONLY_MSG }),
            },
          ],
        };
      }
    );

    // ─── 23. render_still (local-only) ────────────────────────────────
    server.tool(
      "render_still",
      "Renders still frame (local-only operation)",
      {
        id: z.string().describe("Content ID"),
        frame: z.number().optional().describe("Frame number"),
      },
      async ({ id }) => {
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({ id, message: LOCAL_ONLY_MSG }),
            },
          ],
        };
      }
    );

    // ─── 24. get_learning_rules ───────────────────────────────────────
    server.tool(
      "get_learning_rules",
      "Gets learning rules",
      {
        category: z.string().optional().describe("Filter by category"),
      },
      async ({ category }) => {
        let result;
        if (category) {
          result = await db.execute({
            sql: "SELECT * FROM learning_summary WHERE category = ? ORDER BY confidence DESC",
            args: [category],
          });
        } else {
          result = await db.execute(
            "SELECT * FROM learning_summary ORDER BY category, confidence DESC"
          );
        }
        return {
          content: [{ type: "text" as const, text: JSON.stringify(result.rows) }],
        };
      }
    );

    // ─── 25. log_analytics ────────────────────────────────────────────
    server.tool(
      "log_analytics",
      "Logs analytics data for a content item",
      {
        content_id: z.string().describe("Content ID"),
        likes: z.number().describe("Number of likes"),
        comments: z.number().describe("Number of comments"),
        saves: z.number().describe("Number of saves"),
        shares: z.number().describe("Number of shares"),
        reach: z.number().describe("Reach count"),
      },
      async ({ content_id, likes, comments, saves, shares, reach }) => {
        await db.execute({
          sql: `INSERT INTO analytics (content_id, likes, comments, saves, shares, reach)
                VALUES (?, ?, ?, ?, ?, ?)`,
          args: [content_id, likes, comments, saves, shares, reach],
        });
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({
                content_id,
                logged: { likes, comments, saves, shares, reach },
              }),
            },
          ],
        };
      }
    );

    // ─── 26. get_analytics ────────────────────────────────────────────
    server.tool(
      "get_analytics",
      "Gets analytics data",
      {
        content_id: z.string().optional().describe("Filter by content ID"),
        days: z.number().optional().describe("Number of days to look back"),
      },
      async ({ content_id, days }) => {
        let sql: string;
        const args: (string | number)[] = [];

        if (content_id && days) {
          sql = `SELECT * FROM analytics WHERE content_id = ? AND logged_at >= datetime('now', '-' || ? || ' days') ORDER BY logged_at DESC`;
          args.push(content_id, days);
        } else if (content_id) {
          sql = "SELECT * FROM analytics WHERE content_id = ? ORDER BY logged_at DESC";
          args.push(content_id);
        } else if (days) {
          sql = `SELECT * FROM analytics WHERE logged_at >= datetime('now', '-' || ? || ' days') ORDER BY logged_at DESC`;
          args.push(days);
        } else {
          sql = "SELECT * FROM analytics ORDER BY logged_at DESC LIMIT 100";
        }

        const result = await db.execute({ sql, args });
        return {
          content: [{ type: "text" as const, text: JSON.stringify(result.rows) }],
        };
      }
    );
  },
  {
    capabilities: {
      tools: {},
    },
    serverInfo: {
      name: "bbr-content-bridge",
      version: "1.0.0",
    },
  },
  {
    basePath: "/api",
    verboseLogs: false,
  }
);

export { handler as GET, handler as POST, handler as DELETE };
