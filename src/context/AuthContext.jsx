import { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { apiFetch, ensureCsrfToken } from '../api/client.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [student, setStudent] = useState(null);
  const [device, setDevice] = useState(null);
  const [activeDeviceCount, setActiveDeviceCount] = useState(0);
  const [maxDevices, setMaxDevices] = useState(2);
  const [studentLoading, setStudentLoading] = useState(true);

  const [admin, setAdmin] = useState(null);
  const [adminLoading, setAdminLoading] = useState(true);

  const refreshStudent = useCallback(async () => {
    try {
      const data = await apiFetch('/api/auth/me');
      setStudent(data.student);
      setDevice(data.device);
      setActiveDeviceCount(data.active_device_count || 0);
      setMaxDevices(data.max_devices || 2);
      return data;
    } catch {
      setStudent(null);
      setDevice(null);
      setActiveDeviceCount(0);
      return null;
    } finally {
      setStudentLoading(false);
    }
  }, []);

  const refreshAdmin = useCallback(async () => {
    try {
      const data = await apiFetch('/api/admin/me');
      setAdmin(data.admin);
      return data;
    } catch {
      setAdmin(null);
      return null;
    } finally {
      setAdminLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    apiFetch('/api/auth/session')
      .then((data) => {
        if (!active) return;
        const auth = data?.authenticated || {};
        if (auth.student) {
          refreshStudent();
        } else {
          setStudentLoading(false);
        }
        if (auth.admin) {
          refreshAdmin();
        } else {
          setAdminLoading(false);
        }
      })
      .catch(() => {
        if (!active) return;
        ensureCsrfToken().catch(() => {});
        setStudentLoading(false);
        setAdminLoading(false);
      });
    return () => {
      active = false;
    };
  }, [refreshStudent, refreshAdmin]);

  const setStudentSession = useCallback((payload) => {
    setStudent(payload.student);
    setDevice(payload.device);
    setActiveDeviceCount(payload.active_device_count || 1);
    setMaxDevices(payload.max_devices || 2);
    setStudentLoading(false);
  }, []);

  const logoutStudent = useCallback(async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Clear local state regardless
    }
    setStudent(null);
    setDevice(null);
    setActiveDeviceCount(0);
  }, []);

  const setAdminSession = useCallback((adminObj) => {
    setAdmin(adminObj);
    setAdminLoading(false);
  }, []);

  const logoutAdmin = useCallback(async () => {
    try {
      await apiFetch('/api/admin/logout', { method: 'POST' });
    } catch {
      // Clear local state regardless
    }
    setAdmin(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        student,
        device,
        activeDeviceCount,
        maxDevices,
        studentLoading,
        refreshStudent,
        setStudentSession,
        logoutStudent,
        admin,
        adminLoading,
        refreshAdmin,
        setAdminSession,
        logoutAdmin,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
