import type { Handler } from "hono";

type WebRouteHandler<TParams extends Record<string, string>> = (
  request: Request,
  context: { params: Promise<TParams> },
) => Response | Promise<Response>;

type SimpleWebRouteHandler = (request: Request) => Response | Promise<Response>;

/**
 * Adapts a Web-Standard `(request, { params }) => Response` handler to a Hono route handler.
 */
export function adaptRoute<TParams extends Record<string, string> = Record<string, string>>(
  handler: WebRouteHandler<TParams> | SimpleWebRouteHandler,
): Handler {
  return async (c) => {
    const params = c.req.param() as TParams;
    return await (handler as WebRouteHandler<TParams>)(c.req.raw, {
      params: Promise.resolve(params),
    });
  };
}
