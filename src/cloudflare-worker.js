/**
 * Cloudflare Workers M3U8 Proxy
 * 
 * Setup:
 * 1. Go to https://workers.cloudflare.com
 * 2. Create a new worker
 * 3. Paste this code
 * 4. Deploy!
 */

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const pathname = url.pathname;
    const queryString = url.search.slice(1);

    // Dynamic base URL
    const web_server_url = `${url.protocol}//${url.host}`;

    // Extract headers
    const headers = {
      referer: request.headers.get("referer") || "",
      origin: request.headers.get("origin") || "",
    };

    // Handle CORS preflight
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, OPTIONS",
          "Access-Control-Allow-Headers": "*",
        },
      });
    }

    try {
      const result = await routeRequest(pathname, queryString, headers, web_server_url);

      const responseHeaders = new Headers(result.headers);
      responseHeaders.set("Access-Control-Allow-Origin", "*");
      responseHeaders.set("Access-Control-Allow-Methods", "GET, OPTIONS");
      responseHeaders.set("Access-Control-Allow-Headers", "*");

      if (result.isArrayBuffer) {
        return new Response(result.body, {
          status: result.status,
          headers: responseHeaders,
        });
      }

      return new Response(result.body, {
        status: result.status,
        headers: responseHeaders,
      });
    } catch (err) {
      return new Response(`Error: ${err.message}`, {
        status: 500,
        headers: { "Content-Type": "text/plain" },
      });
    }
  },
};

async function routeRequest(pathname, queryString, headers, web_server_url) {
  const params = parseQueryParams(queryString);

  if (pathname === "/m3u8-proxy") {
    const targetUrl = params.url;
    let reqHeaders = {};
    if (params.headers) {
      try {
        reqHeaders = JSON.parse(params.headers);
      } catch (e) {
        reqHeaders = {};
      }
    }
    return handleM3U8Proxy(targetUrl, reqHeaders, web_server_url);
  }

  if (pathname === "/ts-proxy") {
    const targetUrl = params.url;
    let reqHeaders = {};
    if (params.headers) {
      try {
        reqHeaders = JSON.parse(params.headers);
      } catch (e) {
        reqHeaders = {};
      }
    }
    return handleTSProxy(targetUrl, reqHeaders);
  }

  if (pathname === "/" || pathname === "") {
    return {
      status: 200,
      body: `<!DOCTYPE html>
<html>
<head><title>M3U8 Proxy</title></head>
<body>
  <h1>🎬 M3U8 Proxy</h1>
  <p>Running on Cloudflare Workers</p>
  <p>Use: /m3u8-proxy?url=&lt;URL&gt;&headers=&lt;JSON&gt;</p>
</body>
</html>`,
      headers: { "Content-Type": "text/html" },
    };
  }

  return { status: 404, body: "Not Found", headers: { "Content-Type": "text/plain" } };
}

function parseQueryParams(queryString) {
  const params = {};
  if (!queryString) return params;
  const pairs = queryString.split("&");
  for (const pair of pairs) {
    const [key, value] = pair.split("=");
    if (key) {
      params[decodeURIComponent(key)] = value ? decodeURIComponent(value) : "";
    }
  }
  return params;
}

async function handleM3U8Proxy(targetUrl, headers, web_server_url) {
  try {
    const response = await fetch(targetUrl, { headers });
    const m3u8Content = await response.text();
    const processedContent = processM3U8Content(m3u8Content, targetUrl, headers, web_server_url);

    return {
      status: 200,
      body: processedContent,
      headers: { "Content-Type": "application/vnd.apple.mpegurl" },
    };
  } catch (err) {
    return { status: 500, body: `Error: ${err.message}`, headers: { "Content-Type": "text/plain" } };
  }
}

async function handleTSProxy(targetUrl, headers) {
  try {
    const response = await fetch(targetUrl, { headers });
    const arrayBuffer = await response.arrayBuffer();

    return {
      status: 200,
      body: arrayBuffer,
      headers: { "Content-Type": "video/mp2t" },
      isArrayBuffer: true,
    };
  } catch (err) {
    return { status: 500, body: `Error: ${err.message}`, headers: { "Content-Type": "text/plain" } };
  }
}

function processM3U8Content(m3u8Content, baseUrl, headers, web_server_url) {
  const m3u8 = m3u8Content.split("\n").join("\n");
  
  // Check if this is a master playlist with RESOLUTION
  if (m3u8.includes("RESOLUTION=")) {
    const lines = m3u8.split("\n");
    const newLines = [];
    
    for (const line of lines) {
      if (line.startsWith("#")) {
        // Handle all tags that might contain URLs (URI attribute or full URLs)
        if (line.includes("URI=") || /https?:\/\//.test(line)) {
          // Process tags with URI attribute
          if (line.includes("URI=")) {
            const regex = /URI="([^"]+)"|URI=([^\s,]+)/g;
            let processedLine = line;
            let match;
            while ((match = regex.exec(line)) !== null) {
              const uriValue = match[1] || match[2];
              try {
                const uri = new URL(uriValue, baseUrl);
                const proxiedUrl = `${web_server_url}/ts-proxy?url=${encodeURIComponent(uri.href)}&headers=${encodeURIComponent(JSON.stringify(headers))}`;
                processedLine = processedLine.replace(uriValue, proxiedUrl);
              } catch (e) {
                // Keep original if URL parsing fails
              }
            }
            newLines.push(processedLine);
          } else {
            // Handle inline https?:// URLs in comments
            const regex = /https?:\/\/[^\s"']+/g;
            const matchUrl = regex.exec(line);
            if (matchUrl) {
              const processedUrl = `${web_server_url}/ts-proxy?url=${encodeURIComponent(matchUrl[0])}&headers=${encodeURIComponent(JSON.stringify(headers))}`;
              newLines.push(line.replace(regex, processedUrl));
            } else {
              newLines.push(line);
            }
          }
        } else {
          newLines.push(line);
        }
      } else if (line.trim()) {
        // Non-comment, non-empty lines are URLs/paths
        try {
          const uri = new URL(line, baseUrl);
          newLines.push(`${web_server_url}/m3u8-proxy?url=${encodeURIComponent(uri.href)}&headers=${encodeURIComponent(JSON.stringify(headers))}`);
        } catch (e) {
          newLines.push(line);
        }
      } else {
        newLines.push(line);
      }
    }
    
    return newLines.join("\n");
  } else {
    // Media playlist (no RESOLUTION)
    const lines = m3u8.split("\n");
    const newLines = [];
    
    for (const line of lines) {
      if (line.startsWith("#")) {
        // Handle all tags that might contain URLs (URI attribute or full URLs)
        if (line.includes("URI=") || /https?:\/\//.test(line)) {
          // Process tags with URI attribute
          if (line.includes("URI=")) {
            const regex = /URI="([^"]+)"|URI=([^\s,]+)/g;
            let processedLine = line;
            let match;
            while ((match = regex.exec(line)) !== null) {
              const uriValue = match[1] || match[2];
              try {
                const uri = new URL(uriValue, baseUrl);
                const proxiedUrl = `${web_server_url}/ts-proxy?url=${encodeURIComponent(uri.href)}&headers=${encodeURIComponent(JSON.stringify(headers))}`;
                processedLine = processedLine.replace(uriValue, proxiedUrl);
              } catch (e) {
                // Keep original if URL parsing fails
              }
            }
            newLines.push(processedLine);
          } else {
            // Handle inline https?:// URLs in comments
            const regex = /https?:\/\/[^\s"']+/g;
            const matchUrl = regex.exec(line);
            if (matchUrl) {
              const processedUrl = `${web_server_url}/ts-proxy?url=${encodeURIComponent(matchUrl[0])}&headers=${encodeURIComponent(JSON.stringify(headers))}`;
              newLines.push(line.replace(regex, processedUrl));
            } else {
              newLines.push(line);
            }
          }
        } else {
          newLines.push(line);
        }
      } else if (line.trim()) {
        // Non-comment, non-empty lines are URLs/paths
        try {
          const uri = new URL(line, baseUrl);
          newLines.push(`${web_server_url}/ts-proxy?url=${encodeURIComponent(uri.href)}&headers=${encodeURIComponent(JSON.stringify(headers))}`);
        } catch (e) {
          newLines.push(line);
        }
      } else {
        newLines.push(line);
      }
    }
    
    return newLines.join("\n");
  }
}