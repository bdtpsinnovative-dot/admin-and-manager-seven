"use client";

import { useState } from "react";
import { Smartphone, Globe, Sliders, Download, AlertCircle, Save, Loader2 } from "lucide-react";

interface HrAppRelease {
  latest_version_android?: string;
  download_url_android?: string;
  force_update_android?: boolean;
  latest_version_ios?: string;
  download_url_ios?: string;
  force_update_ios?: boolean;
  release_date?: string;
  change_log?: string;
}

interface AppSettings {
  android_app?: {
    maintenance: boolean;
    version: string;
    apk_url: string;
  };
  hr_app_release?: HrAppRelease;
  web_sale?: {
    maintenance: boolean;
  };
  web_manager?: {
    maintenance: boolean;
  };
}

interface Props {
  initialSettings: AppSettings;
  token: string;
}

export default function AppManagementForm({ initialSettings, token }: Props) {
  const [androidMaintenance, setAndroidMaintenance] = useState(
    initialSettings.android_app?.maintenance || false
  );
  const [androidVersion, setAndroidVersion] = useState(
    initialSettings.android_app?.version || "1.0"
  );
  const [androidApkUrl, setAndroidApkUrl] = useState(
    initialSettings.android_app?.apk_url || ""
  );

  // HR Mobile App (iOS & Android) Release Settings
  const [hrAndroidVersion, setHrAndroidVersion] = useState(
    initialSettings.hr_app_release?.latest_version_android || "1.0.1"
  );
  const [hrAndroidApkUrl, setHrAndroidApkUrl] = useState(
    initialSettings.hr_app_release?.download_url_android || ""
  );
  const [hrAndroidForceUpdate, setHrAndroidForceUpdate] = useState(
    initialSettings.hr_app_release?.force_update_android || false
  );
  const [hrIosVersion, setHrIosVersion] = useState(
    initialSettings.hr_app_release?.latest_version_ios || "1.0.1"
  );
  const [hrIosUrl, setHrIosUrl] = useState(
    initialSettings.hr_app_release?.download_url_ios || ""
  );
  const [hrIosForceUpdate, setHrIosForceUpdate] = useState(
    initialSettings.hr_app_release?.force_update_ios || false
  );
  const [hrChangeLog, setHrChangeLog] = useState(
    initialSettings.hr_app_release?.change_log || ""
  );

  const [saleMaintenance, setSaleMaintenance] = useState(
    initialSettings.web_sale?.maintenance || false
  );
  const [managerMaintenance, setManagerMaintenance] = useState(
    initialSettings.web_manager?.maintenance || false
  );

  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const handleSave = async (key: string, value: any) => {
    setSaving(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/system-settings", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ key, value }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.message || "บันทึกข้อมูลล้มเหลว");
      }

      setStatusMsg({ type: "success", text: `บันทึกตั้งค่า '${key}' สำเร็จ` });
    } catch (err: any) {
      console.error(err);
      setStatusMsg({ type: "error", text: err.message || "เกิดข้อผิดพลาดในการเชื่อมต่อ" });
    } finally {
      setSaving(false);
    }
  };

  const saveAll = async () => {
    setSaving(true);
    setStatusMsg(null);
    try {
      // Save Android App settings
      const resAndroid = await fetch("/api/system-settings", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          key: "android_app",
          value: {
            maintenance: androidMaintenance,
            version: androidVersion,
            apk_url: androidApkUrl,
          },
        }),
      });

      // Save HR Mobile App Release settings
      const resHrRelease = await fetch("/api/system-settings", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          key: "hr_app_release",
          value: {
            latest_version_android: hrAndroidVersion,
            download_url_android: hrAndroidApkUrl,
            force_update_android: hrAndroidForceUpdate,
            latest_version_ios: hrIosVersion,
            download_url_ios: hrIosUrl,
            force_update_ios: hrIosForceUpdate,
            release_date: new Date().toISOString().split("T")[0],
            change_log: hrChangeLog,
          },
        }),
      });

      // Save Sale Console settings
      const resSale = await fetch("/api/system-settings", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          key: "web_sale",
          value: { maintenance: saleMaintenance },
        }),
      });

      // Save Manager Console settings
      const resManager = await fetch("/api/system-settings", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          key: "web_manager",
          value: { maintenance: managerMaintenance },
        }),
      });

      if (!resAndroid.ok || !resHrRelease.ok || !resSale.ok || !resManager.ok) {
        throw new Error("เกิดข้อผิดพลาดในการบันทึกค่าบางรายการ");
      }

      setStatusMsg({ type: "success", text: "บันทึกการตั้งค่าระบบทั้งหมดสำเร็จเสร็จเรียบร้อย" });
    } catch (err: any) {
      console.error(err);
      setStatusMsg({ type: "error", text: err.message || "เกิดข้อผิดพลาดการเชื่อมต่อ" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-8 font-sans">
      {/* Title Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h1 className="text-3xl font-extrabold text-slate-900 tracking-tight flex items-center gap-2">
            <Sliders className="w-8 h-8 text-blue-600" />
            ระบบควบคุมและจัดการแอปพลิเคชัน
          </h1>
          <p className="text-slate-500 text-sm mt-1">
            ปรับเปลี่ยนโหมดปรับปรุงระบบเว็บและแอปพลิเคชัน PDA รวมถึงจัดการเวอร์ชันและไฟล์ติดตั้ง (.APK)
          </p>
        </div>
        
        <button
          onClick={saveAll}
          disabled={saving}
          className="flex items-center justify-center gap-2 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-semibold px-6 py-3 rounded-xl shadow-md shadow-blue-500/10 hover:shadow-lg transition-all duration-300 disabled:opacity-50 disabled:cursor-not-allowed text-sm"
        >
          {saving ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Save className="w-4 h-4" />
          )}
          บันทึกการตั้งค่าทั้งหมด
        </button>
      </div>

      {/* Notification Toast Alert */}
      {statusMsg && (
        <div
          className={`flex items-start gap-3 p-4 rounded-xl border text-sm transition-all duration-300 animate-fadeIn ${
            statusMsg.type === "success"
              ? "bg-emerald-50 border-emerald-200 text-emerald-800"
              : "bg-rose-50 border-rose-200 text-rose-800"
          }`}
        >
          <AlertCircle className={`w-5 h-5 flex-shrink-0 ${statusMsg.type === "success" ? "text-emerald-500" : "text-rose-500"}`} />
          <div className="font-medium">{statusMsg.text}</div>
        </div>
      )}

      {/* Control Cards Layout */}
      <div className="space-y-6">
        {/* 0. HR Mobile App (iOS & Android) Release Control Card */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-6 hover:shadow-md transition-shadow duration-300">
          <div className="flex items-center justify-between border-b border-slate-100 pb-4">
            <div className="flex items-center gap-3">
              <div className="bg-blue-50 p-2.5 rounded-lg text-blue-600">
                <Smartphone className="w-6 h-6" />
              </div>
              <div>
                <h2 className="text-lg font-bold text-slate-800">แอปพลิเคชันพนักงานและเซลส์ (HR Mobile App)</h2>
                <p className="text-xs text-slate-400">ควบคุมเวอร์ชันของแอปบน Android และ iOS เลือกว่าจะบังคับอัปเดต หรือแสดงป๊อปอัปแนะนำเมื่อเข้าแอป</p>
              </div>
            </div>
            <span className="text-xs font-semibold px-2.5 py-1 bg-blue-50 text-blue-700 rounded-full border border-blue-200">
              Android & iOS
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* ฝั่ง Android */}
            <div className="p-4 bg-slate-50 rounded-xl space-y-4 border border-slate-100">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-500"></span>
                  ระบบ Android (.APK)
                </h3>
                <label className="flex items-center gap-2 cursor-pointer">
                  <span className="text-xs font-medium text-slate-600">
                    {hrAndroidForceUpdate ? "บังคับอัปเดต" : "แนะนำให้อัปเดต"}
                  </span>
                  <input
                    type="checkbox"
                    checked={hrAndroidForceUpdate}
                    onChange={(e) => setHrAndroidForceUpdate(e.target.checked)}
                    className="sr-only peer"
                  />
                  <div className="w-9 h-5 bg-slate-300 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-rose-500"></div>
                </label>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-500">เลขเวอร์ชันล่าสุด (Android)</label>
                <input
                  type="text"
                  placeholder="เช่น 1.0.2"
                  value={hrAndroidVersion}
                  onChange={(e) => setHrAndroidVersion(e.target.value)}
                  className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-500">ลิงก์ดาวน์โหลด APK (Direct Download URL)</label>
                <input
                  type="url"
                  placeholder="เช่น https://.../hr-app.apk"
                  value={hrAndroidApkUrl}
                  onChange={(e) => setHrAndroidApkUrl(e.target.value)}
                  className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>

            {/* ฝั่ง iOS */}
            <div className="p-4 bg-slate-50 rounded-xl space-y-4 border border-slate-100">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-blue-500"></span>
                  ระบบ iOS (Apple)
                </h3>
                <label className="flex items-center gap-2 cursor-pointer">
                  <span className="text-xs font-medium text-slate-600">
                    {hrIosForceUpdate ? "บังคับอัปเดต" : "แนะนำให้อัปเดต"}
                  </span>
                  <input
                    type="checkbox"
                    checked={hrIosForceUpdate}
                    onChange={(e) => setHrIosForceUpdate(e.target.checked)}
                    className="sr-only peer"
                  />
                  <div className="w-9 h-5 bg-slate-300 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-rose-500"></div>
                </label>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-500">เลขเวอร์ชันล่าสุด (iOS)</label>
                <input
                  type="text"
                  placeholder="เช่น 1.0.2"
                  value={hrIosVersion}
                  onChange={(e) => setHrIosVersion(e.target.value)}
                  className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-500">ลิงก์ TestFlight / App Store URL</label>
                <input
                  type="url"
                  placeholder="เช่น https://testflight.apple.com/join/..."
                  value={hrIosUrl}
                  onChange={(e) => setHrIosUrl(e.target.value)}
                  className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>
          </div>

          {/* Change Log Textarea */}
          <div className="space-y-1.5 pt-2 border-t border-slate-100">
            <label className="text-xs font-bold text-slate-600 block">
              รายละเอียดสิ่งที่เปลี่ยนแปลง / ฟีเจอร์ใหม่ (Change Log ที่จะแสดงใน Pop-up บนมือถือ)
            </label>
            <textarea
              rows={3}
              placeholder="เช่น อัปเดตระบบแชทลูกค้าใหม่, ปรับปรุงความเร็วการโหลด..."
              value={hrChangeLog}
              onChange={(e) => setHrChangeLog(e.target.value)}
              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
        </div>

        {/* Existing Grid Layout */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* 1. Android PDA App Card */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-6 hover:shadow-md transition-shadow duration-300">
          <div className="flex items-center gap-3 border-b border-slate-100 pb-3">
            <div className="bg-emerald-50 p-2.5 rounded-lg text-emerald-600">
              <Smartphone className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-800">เครื่องสแกน PDA (Android App)</h2>
              <p className="text-xs text-slate-400">ควบคุมแอปพลิเคชันเวอร์ชันเครื่องสแกน RFID</p>
            </div>
          </div>

          <div className="space-y-4">
            {/* Maintenance Toggle */}
            <div className="flex items-center justify-between p-3 bg-slate-50 rounded-xl">
              <div>
                <span className="text-sm font-semibold text-slate-700 block">ปิดปรับปรุงระบบชั่วคราว</span>
                <span className="text-xs text-slate-400">แสดงหน้าปิดระบบขัดขวางบนแอป PDA</span>
              </div>
              <label className="relative inline-flex items-center cursor-pointer">
                <input
                  type="checkbox"
                  checked={androidMaintenance}
                  onChange={(e) => setAndroidMaintenance(e.target.checked)}
                  className="sr-only peer"
                />
                <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-emerald-500"></div>
              </label>
            </div>

            {/* Version Input */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-500 uppercase tracking-wider block">เลขเวอร์ชันแอปบังคับใช้งาน</label>
              <input
                type="text"
                placeholder="เช่น 1.0.1"
                value={androidVersion}
                onChange={(e) => setAndroidVersion(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all"
              />
            </div>

            {/* APK URL Input */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                <Download className="w-3.5 h-3.5" /> ลิ้งก์ไฟล์ดาวน์โหลดอัปเดต (.APK)
              </label>
              <input
                type="url"
                placeholder="เช่น http://192.168.9.117:3000/downloads/app-debug.apk"
                value={androidApkUrl}
                onChange={(e) => setAndroidApkUrl(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all"
              />
            </div>
          </div>
        </div>

        {/* 2. Web Console Toggles */}
        <div className="space-y-6">
          {/* Sale Card */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4 hover:shadow-md transition-shadow duration-300">
            <div className="flex items-center gap-3 border-b border-slate-100 pb-3">
              <div className="bg-blue-50 p-2.5 rounded-lg text-blue-600">
                <Globe className="w-6 h-6" />
              </div>
              <div>
                <h2 className="text-lg font-bold text-slate-800">ระบบงานขาย (Web Sale Console)</h2>
                <p className="text-xs text-slate-400">ควบคุมการใช้งานหน้าจอ POS แผนกขาย</p>
              </div>
            </div>

            <div className="flex items-center justify-between p-3 bg-slate-50 rounded-xl">
              <div>
                <span className="text-sm font-semibold text-slate-700 block">ปิดปรับปรุงระบบชั่วคราว</span>
                <span className="text-xs text-slate-400">แผงพนักงานขายจะเข้าใช้งานไม่ได้</span>
              </div>
              <label className="relative inline-flex items-center cursor-pointer">
                <input
                  type="checkbox"
                  checked={saleMaintenance}
                  onChange={(e) => setSaleMaintenance(e.target.checked)}
                  className="sr-only peer"
                />
                <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-blue-500"></div>
              </label>
            </div>
          </div>

          {/* Manager Card */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4 hover:shadow-md transition-shadow duration-300">
            <div className="flex items-center gap-3 border-b border-slate-100 pb-3">
              <div className="bg-indigo-50 p-2.5 rounded-lg text-indigo-600">
                <Sliders className="w-6 h-6" />
              </div>
              <div>
                <h2 className="text-lg font-bold text-slate-800">ระบบผู้จัดการ (Web Manager Console)</h2>
                <p className="text-xs text-slate-400">ควบคุมสิทธิ์และเปิด/ปิดระบบฝ่ายผู้บริหาร</p>
              </div>
            </div>

            <div className="flex items-center justify-between p-3 bg-slate-50 rounded-xl">
              <div>
                <span className="text-sm font-semibold text-slate-700 block">ปิดปรับปรุงระบบชั่วคราว</span>
                <span className="text-xs text-slate-400">หน้าต่าง Manager จะเปิดโมดูลแจ้งปรับปรุง</span>
              </div>
              <label className="relative inline-flex items-center cursor-pointer">
                <input
                  type="checkbox"
                  checked={managerMaintenance}
                  onChange={(e) => setManagerMaintenance(e.target.checked)}
                  className="sr-only peer"
                />
                <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-indigo-500"></div>
              </label>
            </div>
          </div>
        </div>
        </div>
      </div>
    </div>
  );
}
