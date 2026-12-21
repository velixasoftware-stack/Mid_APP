import { Navigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

/**
 * type: CHIEF_ADMIN | CLIENT_USER.
 * Chief Admin pages use `roles`. Lab pages use `screens` (any one is enough)
 * or `adminOnly`: access comes from the screens a user's roles give them, so
 * roles the lab creates itself work like the built-in ones. ADMIN sees all.
 */
export default function ProtectedRoute({ type, roles, screens, adminOnly, children }) {
  const { auth } = useAuth();

  // Chief Admin pages send a signed-out visitor to the separate Chief Admin login.
  const loginPath = type === 'CHIEF_ADMIN' ? '/chief-admin/login' : type === 'PAYOR_USER' ? '/payor/login' : '/';
  if (!auth) return <Navigate to={loginPath} replace />;
  if (auth.user.type !== type) return <Navigate to={loginPath} replace />;

  const home = type === 'CHIEF_ADMIN' ? '/chief-admin' : '/app';
  const userRoles = auth.user.roles || [];
  if (roles && !userRoles.includes('ADMIN') && !roles.some((r) => userRoles.includes(r))) {
    return <Navigate to={home} replace />;
  }
  if (type === 'CLIENT_USER' && !auth.user.isAdmin) {
    if (adminOnly) return <Navigate to={home} replace />;
    const mine = auth.user.screens || [];
    if (screens && !screens.some((s) => mine.includes(s))) return <Navigate to={home} replace />;
  }

  return children;
}
