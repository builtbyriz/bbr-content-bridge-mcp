export default function Home() {
  return (
    <main
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        minHeight: "100vh",
        fontFamily: "system-ui, sans-serif",
        background: "#0a0a0a",
        color: "#ededed",
      }}
    >
      <h1 style={{ fontSize: "2rem", marginBottom: "0.5rem" }}>
        BBR Content Bridge
      </h1>
      <p style={{ color: "#888", marginBottom: "2rem" }}>MCP Server</p>
      <div
        style={{
          padding: "1rem 2rem",
          borderRadius: "8px",
          background: "#1a1a1a",
          border: "1px solid #333",
        }}
      >
        <p style={{ margin: 0 }}>
          <span
            style={{
              display: "inline-block",
              width: 8,
              height: 8,
              borderRadius: "50%",
              background: "#22c55e",
              marginRight: 8,
            }}
          />
          Server running
        </p>
        <p style={{ margin: "0.5rem 0 0", color: "#888", fontSize: "0.875rem" }}>
          Connect via <code style={{ color: "#60a5fa" }}>/api</code> endpoint
        </p>
      </div>
    </main>
  );
}
