import postgres from "postgres";
import { unstable_cache } from "next/cache";
import { validateServerEnv } from "./env";

declare global {
  // eslint-disable-next-line no-var
  var _sql: ReturnType<typeof postgres> | undefined;
}

if (typeof window === "undefined") {
  validateServerEnv();
}

const dbSsl = process.env.DATABASE_CA_CERT
  ? { rejectUnauthorized: true, ca: process.env.DATABASE_CA_CERT.replace(/\\n/g, "\n") }
  : process.env.DATABASE_SSL_STRICT === "true"
  ? { rejectUnauthorized: true }
  : "require";

const sql =
  globalThis._sql ||
  postgres(process.env.DATABASE_URL!, {
    prepare: false,
    ssl: dbSsl,
    max: process.env.NODE_ENV === "production" ? 5 : 20,
    connect_timeout: 15,
    idle_timeout: 20,
    onnotice: () => {},
  });

globalThis._sql = sql;

export const cachedQuery = async <T,>(
  queryFn: () => Promise<T>,
  tags: string[],
  revalidate: number = 3600
): Promise<T> => {
  return unstable_cache(queryFn, tags, { tags, revalidate })();
};

export default sql;