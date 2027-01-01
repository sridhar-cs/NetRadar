import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
  PieChart, Pie, Cell, Legend
} from 'recharts';
import {
  Activity, ShieldAlert, Wifi, ArrowDownRight, ArrowUpRight,
  Pause, Play, Filter, Server, Globe, Radio, Trash2, Download, Search,
  X, Copy, Check, ShieldCheck, Clock, TrendingUp, Database, Cloud
} from 'lucide-react';
import { ref, onValue } from 'firebase/database';
import { db, isFirebaseConfigured } from './firebase';

// புரோட்டோகால் நிறங்கள்
const PROTOCOL_COLORS = {
  HTTPS: '#10b981', // Green
  TCP: '#06b6d4',   // Cyan
  UDP: '#8b5cf6',   // Purple
  DNS: '#f59e0b',   // Amber
  HTTP: '#f43f5e'   // Rose
};

// போலி IP முகவரிகள் மற்றும் டொமைன்கள்
const LOCAL_IPS = ['192.168.1.10', '192.168.1.14', '192.168.1.22', '192.168.1.45'];
const DEST_IPS = [
  { ip: '142.250.190.78', label: 'Google (HTTPS)', country: 'US', isp: 'Google LLC' },
  { ip: '151.101.1.69', label: 'Reddit / CDN', country: 'US', isp: 'Fastly Inc.' },
  { ip: '104.16.132.229', label: 'Cloudflare', country: 'SG', isp: 'Cloudflare' },
  { ip: '8.8.8.8', label: 'Google DNS', country: 'US', isp: 'Google LLC' },
  { ip: '185.199.108.153', label: 'GitHub', country: 'US', isp: 'GitHub Inc.' },
  { ip: '45.33.32.156', label: 'Suspicious Scanner', country: 'RU', isp: 'Unknown Host' }
];
const PROTOCOLS = ['HTTPS', 'TCP', 'UDP', 'DNS', 'HTTP'];
const MOCK_PROCESSES = ['chrome.exe', 'code.exe', 'spotify.exe', 'svchost.exe', 'discord.exe', 'python.exe'];

const PORT_DESCRIPTIONS = {
  20: 'FTP Data',
  21: 'FTP',
  22: 'SSH',
  23: 'Telnet',
  25: 'SMTP',
  53: 'DNS',
  67: 'DHCP Server',
  68: 'DHCP Client',
  80: 'HTTP',
  110: 'POP3',
  123: 'NTP',
  143: 'IMAP',
  443: 'HTTPS',
  445: 'SMB',
  993: 'IMAPS',
  995: 'POP3S',
  3306: 'MySQL',
  3389: 'RDP',
  5432: 'PostgreSQL',
  6379: 'Redis',
  8000: 'HTTP Alt / FastAPI',
  8080: 'HTTP Proxy / Alt',
  8443: 'HTTPS Alt',
  51820: 'WireGuard VPN'
};

const TRUSTED_IPS_KEY = 'netradar_trusted_ips';
const FLAGGED_IPS_KEY = 'netradar_flagged_ips';

const loadIpList = (key) => {
  try {
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

const formatUptime = (totalSec) => {
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return [hrs, mins, secs].map(v => String(v).padStart(2, '0')).join(':');
};

const BACKEND_WS_URL = import.meta.env.VITE_BACKEND_WS_URL || '';
const isHttpsWithoutBackend =
  typeof window !== 'undefined' &&
  window.location.protocol === 'https:' &&
  window.location.hostname !== 'localhost' &&
  window.location.hostname !== '127.0.0.1' &&
  !BACKEND_WS_URL;

const isDeviceOnline = (lastSeen, nowMs) => {
  if (!lastSeen) return false;
  const ts = Date.parse(lastSeen);
  return Number.isFinite(ts) && nowMs - ts < 10000;
};

const getCloudInterfaceMetrics = (dev, ifaceName) => {
  if (
    ifaceName &&
    ifaceName !== 'All Interfaces' &&
    dev?.perInterface &&
    Object.prototype.hasOwnProperty.call(dev.perInterface, ifaceName)
  ) {
    const entry = dev.perInterface[ifaceName];
    return {
      download: Number(entry?.download) || 0,
      upload: Number(entry?.upload) || 0,
      totalPackets: entry?.packets != null ? Number(entry.packets) || 0 : (Number(dev?.totalPackets) || 0)
    };
  }
  if (dev?.perInterface?.['All Interfaces']) {
    const allEntry = dev.perInterface['All Interfaces'];
    return {
      download: Number(allEntry.download) || 0,
      upload: Number(allEntry.upload) || 0,
      totalPackets: allEntry.packets != null ? Number(allEntry.packets) || 0 : (Number(dev?.totalPackets) || 0)
    };
  }
  return {
    download: Number(dev?.download) || 0,
    upload: Number(dev?.upload) || 0,
    totalPackets: Number(dev?.totalPackets) || 0
  };
};

export default function App() {
  const [mode, setMode] = useState(() => (isHttpsWithoutBackend && isFirebaseConfigured ? 'CLOUD' : 'SIMULATION'));
  const [showHttpsLiveNotice, setShowHttpsLiveNotice] = useState(false);
  const [isRunning, setIsRunning] = useState(true);
  const isRunningRef = useRef(isRunning);
  const [interfaces, setInterfaces] = useState([]);
  const [selectedInterface, setSelectedInterface] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Cloud Lab Mode (Firebase RTDB) state
  const [roomCode, setRoomCode] = useState('LAB-1');
  const [cloudDevices, setCloudDevices] = useState({});
  const [selectedDevice, setSelectedDevice] = useState('');
  const selectedDeviceRef = useRef('');
  const [cloudInterface, setCloudInterface] = useState('All Interfaces');
  const cloudInterfaceRef = useRef('All Interfaces');
  const lastCloudSeenRef = useRef('');
  const [cloudNowTs, setCloudNowTs] = useState(() => Date.now());
  const [trafficData, setTrafficData] = useState([]);
  const [packets, setPackets] = useState([]);
  const [alerts, setAlerts] = useState(() => [
    {
      id: 1,
      time: new Date().toTimeString().split(' ')[0],
      type: 'INFO',
      msg: isHttpsWithoutBackend && isFirebaseConfigured
        ? 'Cloud Lab Mode started — streaming lab devices from Firebase'
        : 'Simulation Engine started on Interface: Wi-Fi (wlan0)'
    }
  ]);
  const [protocolFilter, setProtocolFilter] = useState('ALL');
  const [stats, setStats] = useState({
    download: 0,
    upload: 0,
    totalPackets: 0,
    activeAlerts: 0
  });
  const [protocolCounts, setProtocolCounts] = useState({
    HTTPS: 45, TCP: 25, UDP: 15, DNS: 10, HTTP: 5
  });

  // Session Summary state
  const [sessionStats, setSessionStats] = useState({
    peakDownload: 0,
    peakUpload: 0,
    totalDataMB: 0
  });
  const [uptimeSeconds, setUptimeSeconds] = useState(0);

  // Custom Alert Threshold & Toast state
  const [alertThreshold, setAlertThreshold] = useState(50);
  const alertThresholdRef = useRef(50);
  const lastThresholdAlertRef = useRef(0);
  const [toast, setToast] = useState(null);

  // Packet Inspector Drawer state
  const [selectedPacket, setSelectedPacket] = useState(null);
  const [copiedIp, setCopiedIp] = useState(false);

  // IP Watchlist persisted in localStorage
  const [trustedIps, setTrustedIps] = useState(() => loadIpList(TRUSTED_IPS_KEY));
  const [flaggedIps, setFlaggedIps] = useState(() => loadIpList(FLAGGED_IPS_KEY));

  useEffect(() => {
    try {
      localStorage.setItem(TRUSTED_IPS_KEY, JSON.stringify(trustedIps));
    } catch {
      // Ignore storage quota errors
    }
  }, [trustedIps]);

  useEffect(() => {
    try {
      localStorage.setItem(FLAGGED_IPS_KEY, JSON.stringify(flaggedIps));
    } catch {
      // Ignore storage quota errors
    }
  }, [flaggedIps]);

  useEffect(() => {
    alertThresholdRef.current = alertThreshold;
  }, [alertThreshold]);

  // Auto-dismiss toast after 4 seconds
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(timer);
  }, [toast]);

  // Close inspector drawer on Escape key
  useEffect(() => {
    if (!selectedPacket) return;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setSelectedPacket(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedPacket]);

  // Capture uptime timer while running
  useEffect(() => {
    if (!isRunning) return;
    const timer = setInterval(() => {
      setUptimeSeconds(prev => prev + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [isRunning]);

  const recordBandwidthSample = useCallback((download, upload, seconds = 1) => {
    setSessionStats(prev => ({
      peakDownload: Math.max(prev.peakDownload, download),
      peakUpload: Math.max(prev.peakUpload, upload),
      totalDataMB: prev.totalDataMB + ((download + upload) * seconds) / 8
    }));
  }, []);

  const checkThresholdAlert = useCallback((download, upload, timeStr) => {
    const threshold = Number(alertThresholdRef.current);
    if (!Number.isFinite(threshold) || threshold <= 0) return;

    const dlExceeded = download > threshold;
    const ulExceeded = upload > threshold;
    if (!dlExceeded && !ulExceeded) return;

    const nowMs = Date.now();
    if (nowMs - lastThresholdAlertRef.current < 5000) return;
    lastThresholdAlertRef.current = nowMs;

    let detail;
    if (dlExceeded && ulExceeded) {
      detail = `Download (${download} Mbps) & Upload (${upload} Mbps)`;
    } else if (dlExceeded) {
      detail = `Download (${download} Mbps)`;
    } else {
      detail = `Upload (${upload} Mbps)`;
    }

    const msg = `Threshold Exceeded: ${detail} crossed limit of ${threshold} Mbps`;
    setAlerts(prev => [
      {
        id: nowMs + Math.random(),
        time: timeStr,
        type: 'HIGH',
        msg
      },
      ...prev
    ].slice(0, 8));
    setStats(prev => ({
      ...prev,
      activeAlerts: prev.activeAlerts + 1
    }));
    setToast({ id: nowMs, time: timeStr, msg });
  }, []);

  // Fetch available network interfaces from FastAPI backend (skip on HTTPS without backend URL)
  useEffect(() => {
    if (isHttpsWithoutBackend) return;
    let isCancelled = false;

    const loadInterfaces = async () => {
      try {
        const res = await fetch('http://localhost:8000/interfaces');
        if (!res.ok) return;
        const data = await res.json();
        const list = Array.isArray(data) ? data : (Array.isArray(data.interfaces) ? data.interfaces : []);
        if (!isCancelled) {
          setInterfaces(list);
        }
      } catch {
        // Backend may not be running yet; keep ALL as default safely
      }
    };

    loadInterfaces();
    return () => {
      isCancelled = true;
    };
  }, [mode]);

  // Keep pause state ref in sync without reconnecting the WebSocket
  useEffect(() => {
    isRunningRef.current = isRunning;
  }, [isRunning]);

  // லைவ் சிமுலேஷன் லூப் (ஒவ்வொரு 1 நொடிக்கும் இயங்கும்)
  useEffect(() => {
    if (mode !== 'SIMULATION' || !isRunning) return;

    const interval = setInterval(() => {
      const now = new Date();
      const timeStr = now.toTimeString().split(' ')[0];

      // திடீர் டிராஃபிக் உயர்வு (Spike) வருமா என்பதைக் கணிக்க
      const isSpike = Math.random() > 0.88;
      const download = isSpike
        ? Math.floor(Math.random() * 60) + 45
        : Math.floor(Math.random() * 25) + 5;
      const upload = Math.floor(Math.random() * 15) + 2;

      // கிராஃப் டேட்டாவை அப்டேட் செய்ய (கடைசி 20 நொடிகள் மட்டும்)
      setTrafficData(prev => {
        const next = [...prev, { time: timeStr, download, upload }];
        return next.length > 20 ? next.slice(next.length - 20) : next;
      });
      recordBandwidthSample(download, upload);

      // புதிய பாக்கெட் உருவாக்க
      const protocol = isSpike ? 'TCP' : PROTOCOLS[Math.floor(Math.random() * PROTOCOLS.length)];
      const srcIp = LOCAL_IPS[Math.floor(Math.random() * LOCAL_IPS.length)];
      const destObj = isSpike
        ? DEST_IPS[5]
        : DEST_IPS[Math.floor(Math.random() * 5)];
      const portMap = { HTTPS: 443, HTTP: 80, DNS: 53, TCP: 8080, UDP: 51820 };
      const size = Math.floor(Math.random() * 1400) + 64;

      const newPacket = {
        id: Date.now() + Math.random(),
        time: timeStr,
        src: srcIp,
        dst: destObj.ip,
        label: destObj.label,
        country: destObj.country,
        isp: destObj.isp,
        process: isSpike ? 'svchost.exe' : MOCK_PROCESSES[Math.floor(Math.random() * MOCK_PROCESSES.length)],
        protocol,
        port: isSpike ? Math.floor(Math.random() * 1000) + 20 : portMap[protocol],
        size: `${size} B`,
        status: isSpike ? 'FLAGGED' : 'OK'
      };

      setPackets(prev => [newPacket, ...prev].slice(0, 30));

      // புரோட்டோகால் எண்ணிக்கையை அப்டேட் செய்ய
      setProtocolCounts(prev => ({
        ...prev,
        [protocol]: prev[protocol] + 1
      }));

      // மொத்த புள்ளிவிவரங்கள்
      setStats(prev => ({
        download,
        upload,
        totalPackets: prev.totalPackets + 1,
        activeAlerts: isSpike ? prev.activeAlerts + 1 : prev.activeAlerts
      }));

      // அலர்ட் உருவாக்க
      if (isSpike) {
        setAlerts(prev => [
          {
            id: Date.now(),
            time: timeStr,
            type: 'HIGH',
            msg: `Anomaly Detected: Unusual TCP spike (${download} Mbps) from ${destObj.ip} on Port ${newPacket.port}`
          },
          ...prev
        ].slice(0, 8));
      }

      checkThresholdAlert(download, upload, timeStr);
    }, 1000);

    return () => clearInterval(interval);
  }, [mode, isRunning, recordBandwidthSample, checkThresholdAlert]);

  // Live Wi-Fi WebSocket connection to FastAPI backend
  useEffect(() => {
    if (mode !== 'LIVE' || isHttpsWithoutBackend) return;

    let isManualClose = false;
    let hasHandledFailure = false;
    let ws;

    const addConnectionAlert = (msg) => {
      if (isManualClose || hasHandledFailure) return;
      hasHandledFailure = true;

      const timeStr = new Date().toTimeString().split(' ')[0];
      setAlerts(prev => [
        {
          id: Date.now() + Math.random(),
          time: timeStr,
          type: 'HIGH',
          msg
        },
        ...prev
      ].slice(0, 8));
      setStats(prev => ({
        ...prev,
        activeAlerts: prev.activeAlerts + 1
      }));
      setMode('SIMULATION');
    };

    const baseWsUrl = BACKEND_WS_URL
      ? BACKEND_WS_URL.replace(/\/$/, '')
      : 'ws://localhost:8000/ws/traffic';
    const wsUrl = `${baseWsUrl}?interface=${encodeURIComponent(selectedInterface)}`;

    try {
      ws = new WebSocket(wsUrl);
    } catch {
      addConnectionAlert('Live WebSocket connection failed. Falling back to Simulation Mode.');
      return;
    }

    ws.onmessage = (event) => {
      if (!isRunningRef.current) return;

      try {
        const data = JSON.parse(event.data);
        const timeStr = data.time || new Date().toTimeString().split(' ')[0];
        const download = Number(data.download) || 0;
        const upload = Number(data.upload) || 0;
        const totalPackets = Number(data.totalPackets) || 0;
        const connections = Array.isArray(data.connections) ? data.connections : [];

        if (Array.isArray(data.interfaces) && data.interfaces.length > 0) {
          setInterfaces(prev => (
            prev.length === data.interfaces.length && prev.every((v, i) => v === data.interfaces[i])
              ? prev
              : data.interfaces
          ));
        }

        setTrafficData(prev => {
          const next = [...prev, { time: timeStr, download, upload }];
          return next.length > 20 ? next.slice(next.length - 20) : next;
        });
        recordBandwidthSample(download, upload);

        setStats(prev => ({
          ...prev,
          download,
          upload,
          totalPackets
        }));

        checkThresholdAlert(download, upload, timeStr);

        const mappedPackets = connections.map((conn, idx) => ({
          id: `${timeStr}-${idx}-${conn.src}-${conn.dst}-${conn.port}`,
          time: timeStr,
          src: conn.src,
          dst: conn.dst,
          label: 'Live Connection',
          country: conn.country || '--',
          isp: conn.isp || 'Unknown',
          process: conn.process || 'Unknown',
          protocol: conn.protocol,
          port: conn.port,
          size: 'Live',
          status: conn.status
        }));
        setPackets(mappedPackets);

        const nextProtocolCounts = { HTTPS: 0, TCP: 0, UDP: 0, DNS: 0, HTTP: 0 };
        connections.forEach((conn) => {
          if (Object.prototype.hasOwnProperty.call(nextProtocolCounts, conn.protocol)) {
            nextProtocolCounts[conn.protocol] += 1;
          }
        });
        setProtocolCounts(nextProtocolCounts);
      } catch {
        // Ignore malformed payload safely without crashing
      }
    };

    ws.onerror = () => {
      addConnectionAlert(`Live WebSocket error (${wsUrl}). Falling back to Simulation Mode.`);
    };

    ws.onclose = () => {
      addConnectionAlert('Live WebSocket disconnected. Falling back to Simulation Mode.');
    };

    return () => {
      isManualClose = true;
      if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
        ws.close();
      }
    };
  }, [mode, selectedInterface, recordBandwidthSample, checkThresholdAlert]);

  // Keep refs synced and refresh online/offline indicators in Cloud mode
  useEffect(() => {
    selectedDeviceRef.current = selectedDevice;
  }, [selectedDevice]);

  useEffect(() => {
    cloudInterfaceRef.current = cloudInterface;
  }, [cloudInterface]);

  useEffect(() => {
    if (mode !== 'CLOUD') return;
    const timer = setInterval(() => setCloudNowTs(Date.now()), 2000);
    return () => clearInterval(timer);
  }, [mode]);

  // Available interfaces for the currently selected Cloud device
  const cloudInterfaceOptions = useMemo(() => {
    const dev = cloudDevices[selectedDevice];
    if (Array.isArray(dev?.interfaces) && dev.interfaces.length > 0) {
      return dev.interfaces.includes('All Interfaces')
        ? dev.interfaces
        : ['All Interfaces', ...dev.interfaces];
    }
    if (dev?.perInterface && typeof dev.perInterface === 'object') {
      const keys = Object.keys(dev.perInterface).filter(k => k !== 'All Interfaces');
      return ['All Interfaces', ...keys];
    }
    return ['All Interfaces'];
  }, [cloudDevices, selectedDevice]);

  // Apply a single Firebase device snapshot to dashboard state
  const applyCloudDeviceSnapshot = useCallback((deviceName, dev, ifaceOverride) => {
    if (!dev) return;

    const requestedIface = ifaceOverride ?? cloudInterfaceRef.current;
    const hasIface =
      requestedIface === 'All Interfaces' ||
      (dev?.perInterface && Object.prototype.hasOwnProperty.call(dev.perInterface, requestedIface));
    const effectiveIface = hasIface ? requestedIface : 'All Interfaces';

    const timeStr = dev.time || new Date().toTimeString().split(' ')[0];
    const { download, upload, totalPackets } = getCloudInterfaceMetrics(dev, effectiveIface);
    const connections = Array.isArray(dev.connections) ? dev.connections : [];

    setTrafficData(prev => {
      const next = [...prev, { time: timeStr, download, upload }];
      return next.length > 20 ? next.slice(next.length - 20) : next;
    });
    recordBandwidthSample(download, upload, 2);

    setStats(prev => ({
      ...prev,
      download,
      upload,
      totalPackets
    }));

    checkThresholdAlert(download, upload, timeStr);

    const mappedPackets = connections.map((conn, idx) => ({
      id: `cloud-${deviceName}-${timeStr}-${idx}-${conn.src}-${conn.dst}-${conn.port}`,
      time: timeStr,
      src: conn.src,
      dst: conn.dst,
      label: `Cloud • ${deviceName}`,
      country: conn.country || '--',
      isp: conn.isp || 'Unknown',
      process: conn.process || 'Unknown',
      protocol: conn.protocol,
      port: conn.port,
      size: 'Cloud',
      status: conn.status
    }));
    setPackets(mappedPackets);

    const nextProtocolCounts = { HTTPS: 0, TCP: 0, UDP: 0, DNS: 0, HTTP: 0 };
    connections.forEach((conn) => {
      if (Object.prototype.hasOwnProperty.call(nextProtocolCounts, conn.protocol)) {
        nextProtocolCounts[conn.protocol] += 1;
      }
    });
    setProtocolCounts(nextProtocolCounts);
  }, [recordBandwidthSample, checkThresholdAlert]);

  // Cloud Lab Mode: subscribe to Firebase Realtime Database
  useEffect(() => {
    if (mode !== 'CLOUD') return;

    const normalizedRoom = roomCode.trim().toUpperCase().replace(/[.#$[\]/]+/g, '_') || 'LAB-1';

    if (!isFirebaseConfigured || !db) {
      return;
    }

    const devicesRef = ref(db, `rooms/${normalizedRoom}/devices`);
    const unsubscribe = onValue(
      devicesRef,
      (snapshot) => {
        const devicesObj = snapshot.val() || {};
        setCloudDevices(devicesObj);

        const names = Object.keys(devicesObj);
        if (names.length === 0) {
          if (selectedDeviceRef.current) {
            selectedDeviceRef.current = '';
            setSelectedDevice('');
          }
          return;
        }

        const activeName = names.includes(selectedDeviceRef.current)
          ? selectedDeviceRef.current
          : names[0];

        if (activeName !== selectedDeviceRef.current) {
          selectedDeviceRef.current = activeName;
          setSelectedDevice(activeName);
          lastCloudSeenRef.current = '';
        }

        if (!isRunningRef.current) return;

        const dev = devicesObj[activeName];
        const marker = dev?.lastSeen || `${dev?.time || ''}-${dev?.totalPackets || 0}`;
        if (marker !== lastCloudSeenRef.current) {
          lastCloudSeenRef.current = marker;
          applyCloudDeviceSnapshot(activeName, dev);
        }
      },
      (error) => {
        const timeStr = new Date().toTimeString().split(' ')[0];
        setAlerts(prev => [
          {
            id: Date.now() + Math.random(),
            time: timeStr,
            type: 'HIGH',
            msg: `Firebase read error for room ${normalizedRoom}: ${error.message}`
          },
          ...prev
        ].slice(0, 8));
      }
    );

    return () => unsubscribe();
  }, [mode, roomCode, applyCloudDeviceSnapshot]);

  const handleSelectCloudDevice = (nextDevice) => {
    setSelectedDevice(nextDevice);
    selectedDeviceRef.current = nextDevice;
    const dev = cloudDevices[nextDevice];
    const availableIfaces = Array.isArray(dev?.interfaces) && dev.interfaces.length > 0
      ? dev.interfaces
      : ['All Interfaces'];
    const nextIface = availableIfaces.includes(cloudInterfaceRef.current)
      ? cloudInterfaceRef.current
      : 'All Interfaces';
    setCloudInterface(nextIface);
    cloudInterfaceRef.current = nextIface;

    setTrafficData([]);
    setPackets([]);
    setProtocolCounts({ HTTPS: 0, TCP: 0, UDP: 0, DNS: 0, HTTP: 0 });
    setStats(prev => ({
      ...prev,
      download: 0,
      upload: 0,
      totalPackets: 0
    }));
    if (dev && isRunningRef.current) {
      lastCloudSeenRef.current = dev.lastSeen || `${dev.time || ''}-${dev.totalPackets || 0}`;
      applyCloudDeviceSnapshot(nextDevice, dev, nextIface);
    } else {
      lastCloudSeenRef.current = '';
    }
  };

  const handleSelectCloudInterface = (nextIface) => {
    setCloudInterface(nextIface);
    cloudInterfaceRef.current = nextIface;
    setTrafficData([]);
    const dev = cloudDevices[selectedDeviceRef.current];
    if (dev && selectedDeviceRef.current) {
      applyCloudDeviceSnapshot(selectedDeviceRef.current, dev, nextIface);
    } else {
      setStats(prev => ({
        ...prev,
        download: 0,
        upload: 0
      }));
    }
  };

  // பை சார்ட் டேட்டா வடிவமைப்பு
  const pieData = Object.keys(protocolCounts).map(key => ({
    name: key,
    value: protocolCounts[key]
  }));

  // Auto-clear dashboard state when manually switching modes
  const handleModeChange = (nextMode) => {
    if (nextMode === 'LIVE' && isHttpsWithoutBackend) {
      setShowHttpsLiveNotice(true);
      return;
    }

    if (nextMode === mode) {
      setShowHttpsLiveNotice(false);
      return;
    }

    setShowHttpsLiveNotice(false);
    const timeStr = new Date().toTimeString().split(' ')[0];
    setTrafficData([]);
    setPackets([]);
    setStats({
      download: 0,
      upload: 0,
      totalPackets: 0,
      activeAlerts: 0
    });
    setProtocolCounts({
      HTTPS: 0, TCP: 0, UDP: 0, DNS: 0, HTTP: 0
    });
    setSessionStats({
      peakDownload: 0,
      peakUpload: 0,
      totalDataMB: 0
    });
    setUptimeSeconds(0);
    setSelectedPacket(null);
    setToast(null);
    lastThresholdAlertRef.current = 0;
    lastCloudSeenRef.current = '';
    setCloudDevices({});
    setSelectedDevice('');
    selectedDeviceRef.current = '';
    setCloudInterface('All Interfaces');
    cloudInterfaceRef.current = 'All Interfaces';
    const modeLabel = nextMode === 'LIVE'
      ? 'Switched to Live Wi-Fi Mode'
      : nextMode === 'CLOUD'
        ? (isFirebaseConfigured && db
          ? 'Switched to Cloud Lab Mode'
          : 'Cloud Lab Mode selected — paste your Firebase config into src/firebase.js to connect.')
        : 'Switched to Simulation Mode';
    setAlerts([
      {
        id: Date.now() + Math.random(),
        time: timeStr,
        type: nextMode === 'CLOUD' && (!isFirebaseConfigured || !db) ? 'HIGH' : 'INFO',
        msg: modeLabel
      }
    ]);
    setMode(nextMode);
  };

  // IP Watchlist toggle helpers (mutually exclusive)
  const toggleTrustedIp = (ip) => {
    if (!ip) return;
    setTrustedIps(prev => (
      prev.includes(ip) ? prev.filter(item => item !== ip) : [...prev, ip]
    ));
    setFlaggedIps(prev => prev.filter(item => item !== ip));
  };

  const toggleFlaggedIp = (ip) => {
    if (!ip) return;
    setFlaggedIps(prev => (
      prev.includes(ip) ? prev.filter(item => item !== ip) : [...prev, ip]
    ));
    setTrustedIps(prev => prev.filter(item => item !== ip));
  };

  const handleCopyIp = async (ip) => {
    if (!ip) return;
    try {
      await navigator.clipboard.writeText(ip);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = ip;
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    }
    setCopiedIp(true);
    setTimeout(() => setCopiedIp(false), 1800);
  };

  // பாக்கெட் ஃபில்டர் (protocol + live search)
  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredPackets = packets.filter((p) => {
    if (protocolFilter !== 'ALL' && p.protocol !== protocolFilter) {
      return false;
    }
    if (!normalizedQuery) {
      return true;
    }
    return (
      String(p.src ?? '').toLowerCase().includes(normalizedQuery) ||
      String(p.dst ?? '').toLowerCase().includes(normalizedQuery) ||
      String(p.protocol ?? '').toLowerCase().includes(normalizedQuery) ||
      String(p.port ?? '').toLowerCase().includes(normalizedQuery) ||
      String(p.process ?? '').toLowerCase().includes(normalizedQuery)
    );
  });

  // Top 5 destination IPs from current packets
  const topTalkers = useMemo(() => {
    const counts = {};
    packets.forEach((pkt) => {
      if (!pkt.dst) return;
      counts[pkt.dst] = (counts[pkt.dst] || 0) + 1;
    });
    return Object.entries(counts)
      .map(([ip, count]) => ({ ip, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);
  }, [packets]);
  const maxTalkerCount = topTalkers[0]?.count || 1;

  // Export currently visible/filtered packets as CSV
  const handleExportCSV = () => {
    const headers = ['Time', 'Source IP', 'Destination IP', 'Label', 'Country', 'ISP', 'Process', 'Protocol', 'Port', 'Size', 'Status'];
    const escapeCell = (val) => {
      const str = String(val ?? '');
      return /[",\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
    };

    const rows = filteredPackets.map((pkt) => [
      pkt.time,
      pkt.src,
      pkt.dst,
      pkt.label,
      pkt.country || '--',
      pkt.isp || 'Unknown',
      pkt.process || 'Unknown',
      pkt.protocol,
      pkt.port,
      pkt.size,
      pkt.status
    ].map(escapeCell).join(','));

    const csvContent = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', 'netradar-packets.csv');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 p-4 md:p-6">
      {/* ஹெடர் (Header) */}
      <header className="flex flex-col md:flex-row justify-between items-start md:items-center mb-6 pb-4 border-b border-zinc-800 gap-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 bg-emerald-500/10 border border-emerald-500/30 rounded-xl">
            <Activity className="w-6 h-6 text-emerald-400" />
          </div>
          <div>
            <h1 className="text-xl md:text-2xl font-bold tracking-tight text-white flex items-center gap-2">
              NetRadar{' '}
              <span
                className={`text-xs font-mono px-2 py-0.5 rounded-full border ${
                  mode === 'LIVE'
                    ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
                    : mode === 'CLOUD'
                      ? 'bg-purple-500/10 text-purple-400 border-purple-500/30'
                      : 'bg-cyan-500/10 text-cyan-400 border-cyan-500/30'
                }`}
              >
                {mode}
              </span>
            </h1>
            <p className="text-xs text-zinc-400 mt-0.5">Real-Time Network Traffic Analyzer & Packet Monitor</p>
          </div>
        </div>

        <div className="flex items-center flex-wrap gap-3">
          <div className="flex items-center bg-zinc-900 border border-zinc-800 rounded-lg p-0.5 text-xs font-semibold">
            <button
              onClick={() => handleModeChange('SIMULATION')}
              className={`px-3 py-1 rounded-md transition ${
                mode === 'SIMULATION'
                  ? 'bg-cyan-500/20 text-cyan-400 border border-cyan-500/30'
                  : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
              }`}
            >
              Simulation Mode
            </button>
            <button
              onClick={() => handleModeChange('LIVE')}
              className={`px-3 py-1 rounded-md transition ${
                mode === 'LIVE'
                  ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                  : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
              }`}
            >
              Live Wi-Fi Mode
            </button>
            <button
              onClick={() => handleModeChange('CLOUD')}
              className={`px-3 py-1 rounded-md transition ${
                mode === 'CLOUD'
                  ? 'bg-purple-500/20 text-purple-400 border border-purple-500/30'
                  : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
              }`}
            >
              Cloud Lab Mode
            </button>
          </div>

          {mode === 'CLOUD' ? (
            <div className="flex items-center gap-2 flex-wrap">
              <div className="flex items-center gap-1.5 px-2.5 py-1 bg-zinc-900 border border-zinc-800 rounded-lg text-xs">
                <Cloud className="w-3.5 h-3.5 text-purple-400 shrink-0" />
                <input
                  type="text"
                  value={roomCode}
                  onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
                  placeholder="LAB-1"
                  className="bg-transparent text-zinc-200 font-mono text-xs outline-none w-20 uppercase"
                  aria-label="Room Code"
                />
              </div>

              <div className="flex items-center gap-2 px-2.5 py-1 bg-zinc-900 border border-zinc-800 rounded-lg text-xs">
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    selectedDevice && isDeviceOnline(cloudDevices[selectedDevice]?.lastSeen, cloudNowTs)
                      ? 'bg-emerald-400'
                      : 'bg-zinc-500'
                  }`}
                />
                <select
                  value={selectedDevice}
                  onChange={(e) => handleSelectCloudDevice(e.target.value)}
                  className="bg-transparent text-zinc-200 font-mono text-xs outline-none cursor-pointer max-w-[180px]"
                  aria-label="Select lab device"
                >
                  {Object.keys(cloudDevices).length === 0 && (
                    <option value="" className="bg-zinc-900 text-zinc-400">No devices online</option>
                  )}
                  {Object.entries(cloudDevices).map(([name, dev]) => {
                    const online = isDeviceOnline(dev?.lastSeen, cloudNowTs);
                    return (
                      <option key={name} value={name} className="bg-zinc-900 text-zinc-100">
                        {online ? '● ' : '○ '}{name}{online ? '' : ' (Offline)'}
                      </option>
                    );
                  })}
                </select>
                {selectedDevice && !isDeviceOnline(cloudDevices[selectedDevice]?.lastSeen, cloudNowTs) && (
                  <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-zinc-800 text-zinc-400 border border-zinc-700 shrink-0">
                    OFFLINE
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 px-2.5 py-1 bg-zinc-900 border border-zinc-800 rounded-lg text-xs">
                <Wifi className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                <select
                  value={cloudInterfaceOptions.includes(cloudInterface) ? cloudInterface : 'All Interfaces'}
                  onChange={(e) => handleSelectCloudInterface(e.target.value)}
                  className="bg-transparent text-zinc-200 font-mono text-xs outline-none cursor-pointer max-w-[180px]"
                  aria-label="Select cloud device interface"
                >
                  {cloudInterfaceOptions.map((iface) => (
                    <option key={iface} value={iface} className="bg-zinc-900 text-zinc-100">
                      {iface}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2 px-2.5 py-1 bg-zinc-900 border border-zinc-800 rounded-lg text-xs">
              <Wifi className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
              <select
                value={selectedInterface}
                onChange={(e) => setSelectedInterface(e.target.value)}
                className="bg-transparent text-zinc-200 font-mono text-xs outline-none cursor-pointer max-w-[160px]"
                aria-label="Select network interface"
              >
                <option value="ALL" className="bg-zinc-900 text-zinc-100">ALL Interfaces</option>
                {interfaces.map((iface) => (
                  <option key={iface} value={iface} className="bg-zinc-900 text-zinc-100">
                    {iface}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="flex items-center gap-2 px-3 py-1.5 bg-zinc-900 border border-zinc-800 rounded-lg text-xs">
            <span className={`w-2 h-2 rounded-full ${isRunning ? 'bg-emerald-500 animate-pulse' : 'bg-zinc-600'}`} />
            <span className="text-zinc-300 font-mono">{isRunning ? 'LIVE CAPTURE' : 'PAUSED'}</span>
          </div>

          <button
            onClick={() => setIsRunning(!isRunning)}
            className={`flex items-center gap-2 px-4 py-1.5 rounded-lg text-xs font-semibold transition ${isRunning
              ? 'bg-amber-500/10 text-amber-400 border border-amber-500/30 hover:bg-amber-500/20'
              : 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 hover:bg-emerald-500/20'
              }`}
          >
            {isRunning ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            {isRunning ? 'Pause' : 'Resume'}
          </button>
        </div>
      </header>

      {/* Dismissible HTTPS notice when Live Wi-Fi Mode is clicked on a remote HTTPS host */}
      {showHttpsLiveNotice && (
        <div className="mb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-amber-500/10 border border-amber-500/30 rounded-xl px-4 py-3 text-xs text-amber-100">
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-amber-300">Direct Live Wi-Fi Mode Requires Localhost</p>
              <p className="text-zinc-300 mt-0.5 leading-relaxed">
                Direct Live Wi-Fi Mode (WebSocket) only works on localhost. On the live web dashboard, use Cloud Lab Mode with <span className="font-mono text-amber-200">python agent/netradar_agent.py</span> to stream your real Wi-Fi/Ethernet traffic.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => handleModeChange('CLOUD')}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-purple-500/20 text-purple-300 border border-purple-500/40 hover:bg-purple-500/30 transition"
            >
              <Cloud className="w-3.5 h-3.5" />
              Cloud Lab Mode
            </button>
            <button
              onClick={() => setShowHttpsLiveNotice(false)}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 transition"
              aria-label="Dismiss notice"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* டாப் ஸ்டாட்ஸ் கார்டுகள் (Top KPI Cards) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-4">
        <StatCard
          title="Download Speed"
          value={`${stats.download} Mbps`}
          icon={<ArrowDownRight className="w-5 h-5 text-emerald-400" />}
          accent="emerald"
        />
        <StatCard
          title="Upload Speed"
          value={`${stats.upload} Mbps`}
          icon={<ArrowUpRight className="w-5 h-5 text-cyan-400" />}
          accent="cyan"
        />
        <StatCard
          title="Total Packets"
          value={stats.totalPackets.toLocaleString()}
          icon={<Wifi className="w-5 h-5 text-purple-400" />}
          accent="purple"
        />
        <StatCard
          title="Security Alerts"
          value={stats.activeAlerts}
          icon={<ShieldAlert className="w-5 h-5 text-rose-400" />}
          accent="rose"
        />
      </div>

      {/* Session Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 bg-zinc-900/70 border border-zinc-800 rounded-xl px-4 py-2.5 mb-6">
        <div className="flex items-center gap-2.5">
          <TrendingUp className="w-4 h-4 text-emerald-400 shrink-0" />
          <div>
            <p className="text-[10px] uppercase tracking-wider text-zinc-500">Peak Download</p>
            <p className="text-xs font-mono font-semibold text-zinc-200">{sessionStats.peakDownload.toFixed(2)} Mbps</p>
          </div>
        </div>
        <div className="flex items-center gap-2.5">
          <TrendingUp className="w-4 h-4 text-cyan-400 shrink-0" />
          <div>
            <p className="text-[10px] uppercase tracking-wider text-zinc-500">Peak Upload</p>
            <p className="text-xs font-mono font-semibold text-zinc-200">{sessionStats.peakUpload.toFixed(2)} Mbps</p>
          </div>
        </div>
        <div className="flex items-center gap-2.5">
          <Database className="w-4 h-4 text-purple-400 shrink-0" />
          <div>
            <p className="text-[10px] uppercase tracking-wider text-zinc-500">Total Session Data</p>
            <p className="text-xs font-mono font-semibold text-zinc-200">{sessionStats.totalDataMB.toFixed(2)} MB</p>
          </div>
        </div>
        <div className="flex items-center gap-2.5">
          <Clock className="w-4 h-4 text-amber-400 shrink-0" />
          <div>
            <p className="text-[10px] uppercase tracking-wider text-zinc-500">Capture Uptime</p>
            <p className="text-xs font-mono font-semibold text-zinc-200">{formatUptime(uptimeSeconds)}</p>
          </div>
        </div>
      </div>

      {/* கிராஃப் பகுதி (Main Charts Grid) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-6">
        {/* லைவ் பேண்ட்விட்த் கிராஃப் */}
        <div className="lg:col-span-2 bg-zinc-900/70 border border-zinc-800 rounded-xl p-5">
          <div className="flex justify-between items-center mb-4">
            <h2 className="text-sm font-semibold text-zinc-200 flex items-center gap-2">
              <Radio className="w-4 h-4 text-emerald-400" /> Live Bandwidth Traffic (Mbps)
            </h2>
            <span className="text-zinc-300 font-mono text-xs">
              {mode === 'CLOUD'
                ? `Room: ${roomCode || 'LAB-1'} • Device: ${selectedDevice || 'None'} • ${cloudInterfaceOptions.includes(cloudInterface) ? cloudInterface : 'All Interfaces'}`
                : `Interface: ${selectedInterface === 'ALL' ? (mode === 'LIVE' ? 'ALL' : 'wlan0') : selectedInterface}`}
            </span>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={trafficData}>
                <defs>
                  <linearGradient id="colorDown" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#10b981" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="colorUp" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#06b6d4" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#06b6d4" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#27272a" />
                <XAxis dataKey="time" stroke="#71717a" fontSize={11} />
                <YAxis stroke="#71717a" fontSize={11} />
                <Tooltip
                  contentStyle={{ backgroundColor: '#18181b', borderColor: '#3f3f46', borderRadius: '8px', fontSize: '12px' }}
                />
                <Area type="monotone" dataKey="download" stroke="#10b981" strokeWidth={2} fillOpacity={1} fill="url(#colorDown)" name="Download" />
                <Area type="monotone" dataKey="upload" stroke="#06b6d4" strokeWidth={2} fillOpacity={1} fill="url(#colorUp)" name="Upload" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* புரோட்டோகால் பை சார்ட் */}
        <div className="bg-zinc-900/70 border border-zinc-800 rounded-xl p-5 flex flex-col">
          <h2 className="text-sm font-semibold text-zinc-200 flex items-center gap-2 mb-4">
            <Globe className="w-4 h-4 text-cyan-400" /> Protocol Distribution
          </h2>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={pieData}
                  cx="50%"
                  cy="50%"
                  innerRadius={55}
                  outerRadius={80}
                  paddingAngle={4}
                  dataKey="value"
                >
                  {pieData.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={PROTOCOL_COLORS[entry.name]} />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={{ backgroundColor: '#18181b', borderColor: '#3f3f46', borderRadius: '8px', fontSize: '12px' }}
                />
                <Legend iconType="circle" wrapperStyle={{ fontSize: '12px' }} />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* கீழ் பகுதி: லைவ் பாக்கெட் டேபிள் + செக்யூரிட்டி அலர்ட்கள் */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* லைவ் பாக்கெட் டேபிள் */}
        <div className="lg:col-span-2 bg-zinc-900/70 border border-zinc-800 rounded-xl p-5">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 mb-4">
            <h2 className="text-sm font-semibold text-zinc-200 flex items-center gap-2">
              <Server className="w-4 h-4 text-purple-400" /> Live Packet Feed
            </h2>
            <div className="flex items-center gap-2 flex-wrap">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search IP, port, app..."
                  className="bg-zinc-950 border border-zinc-700 rounded pl-8 pr-2.5 py-1 text-[11px] font-mono text-zinc-200 placeholder-zinc-500 focus:outline-none focus:border-emerald-500/50 w-44"
                />
              </div>
              <Filter className="w-3.5 h-3.5 text-zinc-400" />
              {['ALL', ...PROTOCOLS].map(proto => (
                <button
                  key={proto}
                  onClick={() => setProtocolFilter(proto)}
                  className={`px-2.5 py-1 rounded text-[11px] font-mono transition ${protocolFilter === proto
                    ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/40'
                    : 'bg-zinc-800 text-zinc-400 border border-zinc-700 hover:bg-zinc-700'
                    }`}
                >
                  {proto}
                </button>
              ))}
              <button
                onClick={handleExportCSV}
                disabled={filteredPackets.length === 0}
                className="flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] font-mono transition bg-cyan-500/10 text-cyan-400 border border-cyan-500/30 hover:bg-cyan-500/20 disabled:opacity-40 disabled:cursor-not-allowed"
                title="Export visible packets to CSV"
              >
                <Download className="w-3 h-3" />
                Export CSV
              </button>
            </div>
          </div>

          <div className="overflow-x-auto max-h-80 overflow-y-auto">
            <table className="w-full text-left text-xs font-mono">
              <thead className="bg-zinc-950/80 text-zinc-400 sticky top-0 border-b border-zinc-800">
                <tr>
                  <th className="py-2.5 px-3">Time</th>
                  <th className="py-2.5 px-3">Source IP</th>
                  <th className="py-2.5 px-3">Destination</th>
                  <th className="py-2.5 px-3">Process / App</th>
                  <th className="py-2.5 px-3">Protocol</th>
                  <th className="py-2.5 px-3">Port</th>
                  <th className="py-2.5 px-3">Size</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/60">
                {filteredPackets.map(pkt => {
                  const isTrusted = trustedIps.includes(pkt.dst);
                  const isWatchlistFlagged = flaggedIps.includes(pkt.dst);
                  const isRowFlagged = pkt.status === 'FLAGGED' || isWatchlistFlagged;

                  return (
                    <tr
                      key={pkt.id}
                      onClick={() => {
                        setSelectedPacket(pkt);
                        setCopiedIp(false);
                      }}
                      className={`cursor-pointer transition ${isRowFlagged
                        ? 'bg-rose-500/10 hover:bg-rose-500/20'
                        : isTrusted
                          ? 'bg-emerald-500/5 hover:bg-emerald-500/10'
                          : 'hover:bg-zinc-800/40'
                        }`}
                      title="Click to inspect packet details"
                    >
                      <td className="py-2 px-3 text-zinc-400">{pkt.time}</td>
                      <td className="py-2 px-3 text-zinc-300">{pkt.src}</td>
                      <td className="py-2 px-3">
                        <div className="flex items-center gap-1.5">
                          {(isTrusted || isWatchlistFlagged) && (
                            <span
                              className={`w-1.5 h-1.5 rounded-full shrink-0 ${isWatchlistFlagged ? 'bg-rose-400' : 'bg-emerald-400'}`}
                            />
                          )}
                          <span className="text-zinc-200">{pkt.dst}</span>
                          {isTrusted && (
                            <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                              TRUSTED
                            </span>
                          )}
                          {isWatchlistFlagged && (
                            <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-rose-500/15 text-rose-400 border border-rose-500/30">
                              FLAGGED
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                          <span className="text-[10px] text-zinc-500">{pkt.label}</span>
                          {(pkt.country || pkt.isp) && (
                            <span className="px-1.5 py-0.5 rounded text-[9px] font-mono bg-zinc-800/80 text-zinc-300 border border-zinc-700/70">
                              {pkt.country || '--'} • {pkt.isp || 'Unknown'}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-2 px-3 text-cyan-300">{pkt.process || 'Unknown'}</td>
                      <td className="py-2 px-3">
                        <span
                          className="px-2 py-0.5 rounded text-[10px] font-bold"
                          style={{
                            color: PROTOCOL_COLORS[pkt.protocol],
                            backgroundColor: `${PROTOCOL_COLORS[pkt.protocol]}1A`,
                            border: `1px solid ${PROTOCOL_COLORS[pkt.protocol]}40`
                          }}
                        >
                          {pkt.protocol}
                        </span>
                      </td>
                      <td className="py-2 px-3 text-zinc-400">{pkt.port}</td>
                      <td className="py-2 px-3 text-zinc-300">{pkt.size}</td>
                    </tr>
                  );
                })}
                {filteredPackets.length === 0 && (
                  <tr>
                    <td colSpan="7" className="text-center py-6 text-zinc-500">
                      No packets match the selected filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* வலது பகுதி: செக்யூரிட்டி அலர்ட்கள் + Top Talkers */}
        <div className="space-y-6">
          {/* செக்யூரிட்டி அலர்ட் பேனல் */}
          <div className="bg-zinc-900/70 border border-zinc-800 rounded-xl p-5">
            <div className="flex justify-between items-center mb-3">
              <h2 className="text-sm font-semibold text-zinc-200 flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-rose-400" /> Security Alerts
              </h2>
              <button
                onClick={() => setAlerts([])}
                className="text-zinc-500 hover:text-zinc-300 transition"
                title="Clear alerts"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center justify-between gap-2 mb-3 pb-3 border-b border-zinc-800/80">
              <label htmlFor="alert-threshold" className="text-[11px] text-zinc-400 font-medium">
                Alert Threshold (Mbps)
              </label>
              <input
                id="alert-threshold"
                type="number"
                min="1"
                step="1"
                value={alertThreshold}
                onChange={(e) => {
                  const val = e.target.value;
                  setAlertThreshold(val === '' ? '' : Math.max(1, Number(val)));
                }}
                className="w-20 bg-zinc-950 border border-zinc-700 rounded px-2 py-1 text-xs font-mono text-zinc-100 text-right focus:outline-none focus:border-rose-500/50"
              />
            </div>

            <div className="space-y-3 max-h-80 overflow-y-auto pr-1">
              {alerts.map(alert => (
                <div
                  key={alert.id}
                  className={`p-3 rounded-lg border text-xs ${alert.type === 'HIGH'
                    ? 'bg-rose-500/10 border-rose-500/30 text-rose-200'
                    : 'bg-zinc-800/60 border-zinc-700 text-zinc-300'
                    }`}
                >
                  <div className="flex justify-between items-center mb-1">
                    <span className={`font-bold text-[10px] px-1.5 py-0.5 rounded ${alert.type === 'HIGH' ? 'bg-rose-500 text-white' : 'bg-cyan-500/20 text-cyan-400'
                      }`}>
                      {alert.type}
                    </span>
                    <span className="font-mono text-[10px] text-zinc-400">{alert.time}</span>
                  </div>
                  <p className="leading-relaxed">{alert.msg}</p>
                </div>
              ))}
              {alerts.length === 0 && (
                <div className="text-center py-8 text-zinc-500 text-xs">
                  No active security alerts. Network is clean.
                </div>
              )}
            </div>
          </div>

          {/* Top Talkers */}
          <div className="bg-zinc-900/70 border border-zinc-800 rounded-xl p-5">
            <h2 className="text-sm font-semibold text-zinc-200 flex items-center gap-2 mb-4">
              <Globe className="w-4 h-4 text-emerald-400" /> Top Talkers
            </h2>
            <div className="space-y-3">
              {topTalkers.map(talker => (
                <div key={talker.ip}>
                  <div className="flex justify-between items-center text-xs font-mono mb-1">
                    <span className="text-zinc-200 truncate pr-2">{talker.ip}</span>
                    <span className="text-cyan-400 shrink-0">{talker.count}</span>
                  </div>
                  <div className="h-1.5 w-full bg-zinc-800 rounded-full overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-cyan-500 to-emerald-400 transition-all duration-300"
                      style={{ width: `${(talker.count / maxTalkerCount) * 100}%` }}
                    />
                  </div>
                </div>
              ))}
              {topTalkers.length === 0 && (
                <div className="text-center py-4 text-zinc-500 text-xs">
                  No destination data yet.
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Packet Inspector Slide-Over Drawer */}
      {selectedPacket && (() => {
        const isTrusted = trustedIps.includes(selectedPacket.dst);
        const isWatchlistFlagged = flaggedIps.includes(selectedPacket.dst);
        const portDesc = PORT_DESCRIPTIONS[Number(selectedPacket.port)] || 'Custom / Dynamic Port';

        return (
          <div className="fixed inset-0 z-40 flex justify-end">
            <div
              className="absolute inset-0 bg-black/50 backdrop-blur-[1px]"
              onClick={() => setSelectedPacket(null)}
            />
            <aside
              className="relative w-full max-w-sm bg-zinc-950 border-l border-zinc-800 h-full shadow-2xl flex flex-col p-5 overflow-y-auto"
              role="dialog"
              aria-modal="true"
              aria-label="Packet Inspector"
            >
              <div className="flex items-center justify-between pb-4 border-b border-zinc-800">
                <div>
                  <h3 className="text-base font-bold text-white flex items-center gap-2">
                    <Server className="w-4 h-4 text-cyan-400" /> Packet Inspector
                  </h3>
                  <p className="text-[11px] text-zinc-400 mt-0.5">Detailed connection metadata</p>
                </div>
                <button
                  onClick={() => setSelectedPacket(null)}
                  className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 transition"
                  aria-label="Close inspector"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="mt-4 flex items-center justify-between bg-zinc-900/70 border border-zinc-800 rounded-lg px-3 py-2.5">
                <div>
                  <p className="text-[10px] uppercase tracking-wider text-zinc-500">Destination IP</p>
                  <p className="text-sm font-mono font-semibold text-white mt-0.5">{selectedPacket.dst}</p>
                </div>
                <button
                  onClick={() => handleCopyIp(selectedPacket.dst)}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-[11px] font-mono bg-zinc-800 text-zinc-200 border border-zinc-700 hover:bg-zinc-700 transition"
                >
                  {copiedIp ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5 text-cyan-400" />}
                  {copiedIp ? 'Copied' : 'Copy IP'}
                </button>
              </div>

              {(isTrusted || isWatchlistFlagged) && (
                <div className="mt-3">
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border ${
                      isWatchlistFlagged
                        ? 'bg-rose-500/10 text-rose-400 border-rose-500/30'
                        : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
                    }`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full ${isWatchlistFlagged ? 'bg-rose-400' : 'bg-emerald-400'}`} />
                    {isWatchlistFlagged ? 'Watchlist: Flagged Suspicious' : 'Watchlist: Trusted IP'}
                  </span>
                </div>
              )}

              <div className="mt-5 space-y-2.5 text-xs">
                <InspectorRow label="Time" value={selectedPacket.time} mono />
                <InspectorRow label="Source IP" value={selectedPacket.src} mono />
                <InspectorRow label="Destination IP" value={selectedPacket.dst} mono />
                <InspectorRow label="Label" value={selectedPacket.label} />
                {(selectedPacket.country || selectedPacket.isp) && (
                  <div className="flex items-center justify-between gap-4 py-2 border-b border-zinc-800/70">
                    <span className="text-zinc-400 shrink-0">Location / ISP</span>
                    <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-zinc-800/80 text-zinc-200 border border-zinc-700/70 truncate">
                      {selectedPacket.country || '--'} • {selectedPacket.isp || 'Unknown'}
                    </span>
                  </div>
                )}
                <InspectorRow label="Process / App" value={selectedPacket.process || 'Unknown'} mono accent="text-cyan-300" />
                <div className="flex items-center justify-between py-2 border-b border-zinc-800/70">
                  <span className="text-zinc-400">Protocol</span>
                  <span
                    className="px-2 py-0.5 rounded text-[10px] font-bold font-mono"
                    style={{
                      color: PROTOCOL_COLORS[selectedPacket.protocol],
                      backgroundColor: `${PROTOCOL_COLORS[selectedPacket.protocol]}1A`,
                      border: `1px solid ${PROTOCOL_COLORS[selectedPacket.protocol]}40`
                    }}
                  >
                    {selectedPacket.protocol}
                  </span>
                </div>
                <InspectorRow label="Port" value={`${selectedPacket.port} (${portDesc})`} mono />
                <InspectorRow label="Size" value={selectedPacket.size} mono />
                <div className="flex items-center justify-between py-2 border-b border-zinc-800/70">
                  <span className="text-zinc-400">Status</span>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-bold font-mono ${
                      selectedPacket.status === 'FLAGGED'
                        ? 'bg-rose-500/20 text-rose-400 border border-rose-500/30'
                        : 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                    }`}
                  >
                    {selectedPacket.status}
                  </span>
                </div>
              </div>

              <div className="mt-6 pt-4 border-t border-zinc-800 grid grid-cols-2 gap-2.5">
                <button
                  onClick={() => toggleTrustedIp(selectedPacket.dst)}
                  className={`flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold border transition ${
                    isTrusted
                      ? 'bg-emerald-500/25 text-emerald-300 border-emerald-400/60'
                      : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30 hover:bg-emerald-500/20'
                  }`}
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  {isTrusted ? 'Trusted' : 'Mark Trusted'}
                </button>
                <button
                  onClick={() => toggleFlaggedIp(selectedPacket.dst)}
                  className={`flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold border transition ${
                    isWatchlistFlagged
                      ? 'bg-rose-500/25 text-rose-300 border-rose-400/60'
                      : 'bg-rose-500/10 text-rose-400 border-rose-500/30 hover:bg-rose-500/20'
                  }`}
                >
                  <ShieldAlert className="w-3.5 h-3.5" />
                  {isWatchlistFlagged ? 'Flagged' : 'Flag Suspicious'}
                </button>
              </div>
            </aside>
          </div>
        );
      })()}

      {/* Threshold Toast Notification */}
      {toast && (
        <div
          className="fixed bottom-5 right-5 z-50 max-w-sm bg-zinc-900 border border-rose-500/40 rounded-xl shadow-2xl p-3.5 text-xs text-rose-100"
          role="alert"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <div>
                <div className="flex items-center gap-2 mb-0.5">
                  <span className="font-bold text-[10px] px-1.5 py-0.5 rounded bg-rose-500 text-white">HIGH</span>
                  <span className="font-mono text-[10px] text-zinc-400">{toast.time}</span>
                </div>
                <p className="leading-relaxed text-zinc-200">{toast.msg}</p>
              </div>
            </div>
            <button
              onClick={() => setToast(null)}
              className="text-zinc-400 hover:text-white transition shrink-0"
              aria-label="Dismiss notification"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function InspectorRow({ label, value, mono = false, accent = 'text-zinc-100' }) {
  return (
    <div className="flex items-center justify-between gap-4 py-2 border-b border-zinc-800/70">
      <span className="text-zinc-400 shrink-0">{label}</span>
      <span className={`text-right truncate ${mono ? 'font-mono' : ''} ${accent}`}>{value}</span>
    </div>
  );
}

// KPI கார்டு காம்போனன்ட்
function StatCard({ title, value, icon, accent }) {
  const borderColors = {
    emerald: 'border-emerald-500/20 hover:border-emerald-500/40',
    cyan: 'border-cyan-500/20 hover:border-cyan-500/40',
    purple: 'border-purple-500/20 hover:border-purple-500/40',
    rose: 'border-rose-500/20 hover:border-rose-500/40'
  };

  return (
    <div className={`bg-zinc-900/70 border ${borderColors[accent]} rounded-xl p-4 transition`}>
      <div className="flex justify-between items-start">
        <div>
          <p className="text-xs text-zinc-400 font-medium">{title}</p>
          <p className="text-2xl font-bold font-mono text-white mt-1.5">{value}</p>
        </div>
        <div className="p-2 bg-zinc-950 rounded-lg border border-zinc-800">
          {icon}
        </div>
      </div>
    </div>
  );
}
