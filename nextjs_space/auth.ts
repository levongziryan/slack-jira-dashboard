import NextAuth, { CredentialsSignin } from 'next-auth';
import CredentialsProvider from 'next-auth/providers/credentials';
import { PrismaAdapter } from '@auth/prisma-adapter';
import { prisma } from '@/lib/prisma';
import bcrypt from 'bcryptjs';
import { clientIp, loginBlockedFor, registerLoginFailure, registerLoginSuccess } from '@/lib/login-limit';
import { logError } from '@/lib/error-log';

// Код ошибки виден клиенту в ответе signIn (res.code).
class TooManyAttempts extends CredentialsSignin {
  code = 'too_many_attempts';
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  trustHost: true,
  adapter: PrismaAdapter(prisma),
  session: { strategy: 'jwt' },
  pages: {
    signIn: '/login',
  },
  providers: [
    CredentialsProvider({
      name: 'credentials',
      credentials: {
        email: { label: 'Email', type: 'email' },
        password: { label: 'Password', type: 'password' },
      },
      async authorize(credentials, request) {
        if (!credentials?.email || !credentials?.password) return null;
        const email = credentials.email as string;
        const ip = clientIp(request);
        if (loginBlockedFor(ip, email) > 0) throw new TooManyAttempts();

        const user = await prisma.user.findUnique({ where: { email } });
        const valid = !!user?.password && await bcrypt.compare(credentials.password as string, user.password);
        if (!valid) {
          const blocked = registerLoginFailure(ip, email);
          const text = blocked
            ? `Неудачная попытка входа, вход заблокирован на 15 минут (IP ${ip ?? 'неизвестен'})`
            : `Неудачная попытка входа (IP ${ip ?? 'неизвестен'})`;
          // В журнал пишется только для существующей учётной записи: у журнала есть владелец.
          await logError(user?.id ?? null, 'login', text);
          if (blocked) throw new TooManyAttempts();
          return null;
        }
        registerLoginSuccess(ip, email);
        return { id: user!.id, name: user!.name, email: user!.email };
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.id = user.id;
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user && token.id) {
        session.user.id = token.id as string;
      }
      return session;
    },
  },
});
