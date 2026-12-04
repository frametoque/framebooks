import { cache } from "react";
import { cookies } from "next/headers";
import { NextAuthOptions, getServerSession } from "next-auth";
import GoogleProvider from "next-auth/providers/google";
import sql from "@/lib/db";

export const authOptions: NextAuthOptions = {
  providers: [
    GoogleProvider({
      clientId: process.env.GOOGLE_CLIENT_ID || "",
      clientSecret: process.env.GOOGLE_CLIENT_SECRET || "",
    }),
  ],
  callbacks: {
    async signIn({ user, account, profile }) {
      if (!user.email) return false;

      // Skip SaaS users table upsert when Google OAuth is being used solely as Admin 2FA
      if (account?.provider === 'google') {
        try {
          const cookieStore = await cookies();
          if (cookieStore.get("framebooks-admin-2fa-pending")?.value) {
            return true;
          }
        } catch {}
      }

      const email = user.email.trim().toLowerCase();
      const avatarUrl = user.image || (profile as any)?.picture || null;
      // Check if user exists by email (case-insensitive)
      const existing = await sql`SELECT id, is_banned, deleted_at FROM users WHERE LOWER(email) = ${email} LIMIT 1`;

      if (existing.length > 0 && (existing[0].is_banned || existing[0].deleted_at)) {
        return false;
      }

      if (existing.length === 0) {
        await sql`
          INSERT INTO users (email, full_name, avatar_url, role, last_login_at, created_at)
          VALUES (${email}, ${user.name || ''}, ${avatarUrl}, 'pending', NOW(), NOW())
          ON CONFLICT (email) DO UPDATE SET 
            last_login_at = NOW(),
            avatar_url = COALESCE(EXCLUDED.avatar_url, users.avatar_url)
        `;
      } else {
        await sql`
          UPDATE users 
          SET full_name = COALESCE(full_name, ${user.name || ''}),
              avatar_url = COALESCE(${avatarUrl}, avatar_url),
              last_login_at = NOW()
          WHERE LOWER(email) = ${email}
        `;
      }

      return true;
    },
    async session({ session, token }) {
      const email = (session?.user?.email || (token?.email as string) || "").trim().toLowerCase();
      if (email) {
        if (!session.user) session.user = {} as any;
        session.user.email = email;
        session.user.id = (token?.id as string) || (token?.sub as string) || "";
        (session.user as any).dbId = token?.dbId;
        (session.user as any).systemRole = token?.systemRole || 'user';
        (session.user as any).isBanned = !!token?.isBanned;
        (session.user as any).tenantId = token?.tenantId;
        (session.user as any).role = token?.role;
        if (token?.isAdminAccount) {
          if (token?.name) session.user.name = token.name as string;
          if (token?.picture) session.user.image = token.picture as string;
          return session;
        }
        if (token?.picture) {
          session.user.image = token.picture as string;
          try {
            await sql`
              UPDATE users 
              SET avatar_url = COALESCE(avatar_url, ${token.picture as string}) 
              WHERE LOWER(email) = ${email} AND avatar_url IS NULL
            `;
          } catch {}
        }
        if (token?.name) session.user.name = token.name as string;

        // Keep last_login_at updated on active user sessions (throttled to 1 hour)
        sql`
          UPDATE users 
          SET last_login_at = NOW() 
          WHERE LOWER(email) = ${email} 
            AND (last_login_at IS NULL OR last_login_at < NOW() - INTERVAL '1 hour')
        `.catch(() => {});

        // Always sync tenant_id and role from users so workspace switching reflects immediately
        try {
          const dbUser = await sql`
            SELECT id, tenant_id, role, system_role, is_banned, deleted_at, full_name, avatar_url 
            FROM users 
            WHERE LOWER(email) = ${email} 
            LIMIT 1
          `;
          if (dbUser.length > 0) {
            if (dbUser[0].is_banned || dbUser[0].deleted_at) {
              session.user.id = "";
              (session.user as any).dbId = null;
              (session.user as any).tenantId = null;
              (session.user as any).role = null;
              (session.user as any).isBanned = true;
              return session;
            }
            session.user.id = String(dbUser[0].id);
            (session.user as any).dbId = dbUser[0].id;
            (session.user as any).tenantId = dbUser[0].tenant_id;
            (session.user as any).role = dbUser[0].role;
            (session.user as any).systemRole = dbUser[0].system_role || 'user';
            (session.user as any).isBanned = false;
            if (dbUser[0].full_name && !session.user.name) {
              session.user.name = dbUser[0].full_name;
            }
            if (dbUser[0].avatar_url) {
              session.user.image = dbUser[0].avatar_url;
            }
          }
        } catch (err) {
          console.error("[Session Callback] DB lookup failed:", err);
        }
      }
      return session;
    },
    async jwt({ token, user, account, profile, trigger }) {
      if (account?.provider) {
        token.authProvider = account.provider;
      }
      if (user) {
        const idVal = String((user as any).dbId || user.id);
        token.sub = idVal;
        token.id = idVal;
        if (user.email) token.email = user.email.trim().toLowerCase();
        if (user.image) token.picture = user.image;
        if (user.name) token.name = user.name;
        if ((user as any).dbId) token.dbId = (user as any).dbId;
        if ((user as any).systemRole) token.systemRole = (user as any).systemRole;
        if ((user as any).isBanned !== undefined) token.isBanned = (user as any).isBanned;
        if ((user as any).isAdminAccount) token.isAdminAccount = true;
        if ((user as any).tenantId) token.tenantId = (user as any).tenantId;
        if ((user as any).role) token.role = (user as any).role;

        // Ensure last_login_at is marked when a token is issued for user
        const loginEmail = (user.email || '').trim().toLowerCase();
        if (loginEmail && !(user as any).isAdminAccount) {
          sql`UPDATE users SET last_login_at = NOW() WHERE LOWER(email) = ${loginEmail}`.catch(() => {});
        }
      }
      if (profile) {
        if ((profile as any).picture) token.picture = (profile as any).picture;
        if ((profile as any).name) token.name = (profile as any).name;
        if ((profile as any).email) token.email = (profile as any).email.trim().toLowerCase();
      }

      // Populate or refresh tenantId, role, and dbId when missing or on explicit session update
      if (!token.isAdminAccount && token.email && (trigger === "update" || !token.tenantId || token.dbId === undefined)) {
        try {
          const dbUser = await sql`
            SELECT id, tenant_id, role, system_role, is_banned, full_name, avatar_url 
            FROM users 
            WHERE LOWER(email) = ${token.email} 
            LIMIT 1
          `;
          if (dbUser.length > 0) {
            token.sub = String(dbUser[0].id);
            token.id = String(dbUser[0].id);
            token.dbId = dbUser[0].id;
            token.tenantId = dbUser[0].tenant_id;
            token.role = dbUser[0].role;
            token.systemRole = dbUser[0].system_role || 'user';
            token.isBanned = !!dbUser[0].is_banned;
            if (dbUser[0].full_name && !token.name) token.name = dbUser[0].full_name;
            if (dbUser[0].avatar_url && !token.picture) token.picture = dbUser[0].avatar_url;
          }
        } catch {}
      }
      return token;
    }
  },
  pages: {
    signIn: '/login',
    error: '/login',
  },
  session: {
    strategy: "jwt"
  },
  secret: process.env.NEXTAUTH_SECRET,
};

/**
 * Returns current authenticated user and session, cached per request.
 */
export const auth = cache(async function auth() {
  const session = await getServerSession(authOptions);
  return { 
    userId: session?.user?.id || ((session?.user as any)?.dbId ? String((session?.user as any).dbId) : null),
    user: session?.user || null,
    session 
  };
});

/**
 * Returns user details from active session, cached per request.
 */
export const currentUser = cache(async function currentUser() {
  const session = await getServerSession(authOptions);
  if (!session?.user) return null;
  return {
    id: session.user.id,
    email: session.user.email,
    emailAddresses: [{ emailAddress: session.user.email }],
    primaryEmailAddress: { emailAddress: session.user.email },
    firstName: session.user.name?.split(' ')[0] || "",
    lastName: session.user.name?.split(' ').slice(1).join(' ') || "",
    fullName: session.user.name || "",
    tenantId: (session.user as any).tenantId,
    role: (session.user as any).role,
    publicMetadata: {
      tenant_id: (session.user as any).tenantId,
      role: (session.user as any).role,
    }
  };
});
