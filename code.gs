// ╔══════════════════════════════════════════════════════════════╗
// ║   LINE Messaging API — Stock Price Alert (Flex Message)      ║
// ║   แจ้งเตือนหุ้น "ราคาใกล้เคียงแล้ว" ช่วงตลาดสหรัฐเปิดทำการ  ║
// ╚══════════════════════════════════════════════════════════════╝
//
// ══ วิธีตั้งค่า ══════════════════════════════════════════════════
//  1. ไปที่ LINE Developers Console: https://developers.line.biz
//     - สร้าง Provider → สร้าง Messaging API Channel
//     - เปิด "Allow bot to join group chats" ถ้าจะส่งเข้า group
//     - คัดลอก Channel Access Token (Long-lived) จาก Basic settings
//  2. หา USER_ID หรือ GROUP_ID ของตัวเอง:
//     - ส่วนตัว: เปิด LINE app → เพิ่มบอทเป็นเพื่อน → ดู User ID ใน Console
//     - กลุ่ม: เพิ่มบอทเข้ากลุ่ม → ดู Group ID จาก Webhook log
//  3. ใส่ค่าทั้งหมดด้านล่าง
//  4. รัน setupTrigger() ครั้งเดียวเพื่อตั้ง Trigger
// ═════════════════════════════════════════════════════════════════

// ── การตั้งค่าหลัก ──────────────────────────────────────────────
const CONFIG = {
  LINE_CHANNEL_TOKEN : "EQZrDtc4VCeSF0D4T7tuZOr6395ki3in463TZMjmVrJmwblUdzr2a+4roDJ6rg1HCOlsgK5zc2yQyVeE7vrfzY4MWpf3GjKPPySMCQYbUYTAcFFb6q5MnUHsNtHC6ZgdIWS4RLSrVPw3HT+9YNZvHwdB04t89/1O/w1cDnyilFU=",  // ← ใส่ token
  LINE_TARGET_ID     : "Uc8a5b6237300b64ae1627f42fb007d9a",        // ← ใส่ user/group id

  SHEET_NAME         : "แผนการลงทุน",
  TRIGGER_KEYWORD    : "ราคาใกล้เคียงแล้ว",

  // คอลัมน์ใน Sheet (นับจาก 1)
  COL_TICKER  : 1,   // A - ชื่อหุ้น
  COL_STATUS  : 2,   // B - สถานะ
  COL_TARGET  : 3,   // C - ราคาที่จะซื้อ
  COL_CURRENT : 4,   // D - ราคาปัจจุบัน

  DATA_START_ROW : 3,    // แถวแรกของข้อมูล (ข้ามหัวตาราง)
  DATA_END_ROW   : 52,   // แถวสุดท้ายของ section หลัก

  // ── เวลาทำการตลาดสหรัฐ (เวลาไทย UTC+7) ──────────────────────
  // NYSE/NASDAQ เปิด 09:30–16:00 ET  →  ไทย 20:30–03:00 (ข้ามวัน)
  // ใช้ HOUR แบบ 24hr เวลาไทย
  MARKET_OPEN_HOUR  : 20,   // 20:30 ไทย (09:30 ET)
  MARKET_OPEN_MIN   : 30,
  MARKET_CLOSE_HOUR : 3,    // 03:00 ไทย (16:00 ET) วันถัดไป
  MARKET_CLOSE_MIN  : 0,

  // ── Theme สี ─────────────────────────────────────────────────
  COLOR_HEADER_BG   : "#0A0A2E",  // กรมท่าเข้ม
  COLOR_ACCENT      : "#00D4AA",  // เขียวมิ้นต์
  COLOR_BUY         : "#00C853",  // เขียว — ราคาต่ำกว่าเป้า (น่าซื้อ)
  COLOR_WATCH       : "#FF9800",  // ส้ม — ราคาสูงกว่าเป้าเล็กน้อย
  COLOR_TEXT_LIGHT  : "#FFFFFF",
  COLOR_TEXT_GRAY   : "#8B9BB4",
  COLOR_SEPARATOR   : "#1E2A45",
  COLOR_CARD_BG     : "#0D1B2A",
};

// ═════════════════════════════════════════════════════════════════
// ฟังก์ชันหลัก — เรียกจาก Time-based Trigger
// ═════════════════════════════════════════════════════════════════
function checkAndNotify() {
  if (!isMarketHours()) {
    Logger.log("⏸ ไม่อยู่ในช่วงเวลาทำการตลาดสหรัฐ — ข้ามการตรวจสอบ");
    return;
  }

  const sheet = SpreadsheetApp.getActiveSpreadsheet()
                              .getSheetByName(CONFIG.SHEET_NAME);
  if (!sheet) {
    Logger.log(`❌ ไม่พบ Sheet: "${CONFIG.SHEET_NAME}"`);
    return;
  }

  const alerts = collectAlertsWithDedup(sheet);

  if (alerts.length === 0) {
    Logger.log("✅ ไม่มีหุ้นที่ trigger ณ ตอนนี้");
    return;
  }

  const flexMessage = buildFlexMessage(alerts);
  sendLineMessage(flexMessage);
  Logger.log(`📨 ส่งแจ้งเตือน ${alerts.length} รายการสำเร็จ`);
}

// ═════════════════════════════════════════════════════════════════
// เช็คว่าอยู่ในช่วงเวลาตลาดสหรัฐเปิดหรือไม่ (เวลาไทย)
// ตลาดเปิด 20:30 — 03:00 (ข้ามคืน) และวันจันทร์–ศุกร์ฝั่ง ET
// ═════════════════════════════════════════════════════════════════
function isMarketHours() {
  const now     = new Date();
  const thTime  = new Date(now.toLocaleString("en-US", { timeZone: "Asia/Bangkok" }));
  const dayOfWk = thTime.getDay(); // 0=อาทิตย์, 1=จันทร์ ... 6=เสาร์
  const hour    = thTime.getHours();
  const min     = thTime.getMinutes();
  const curMins = hour * 60 + min;

  const openMins  = 20 * 60 + 30;  // 20:30 น.
  const closeMins =  3 * 60 +  0;  // 03:00 น.

  // ตลาดเปิดคืนวันจันทร์–ศุกร์ (20:30 เป็นต้นไป)
  // และช่วงหลังเที่ยงคืนของวันอังคาร–เสาร์ (00:00–03:00)
  const isEveningSession = curMins >= openMins && dayOfWk >= 1 && dayOfWk <= 5;
  const isMorningSession = curMins < closeMins && dayOfWk >= 2 && dayOfWk <= 6;

  return isEveningSession || isMorningSession;
}

// ═════════════════════════════════════════════════════════════════
// รวบรวมหุ้นที่ status = "ราคาใกล้เคียงแล้ว"
// ═════════════════════════════════════════════════════════════════
function collectAlerts(sheet) {
  const alerts = [];
  for (let row = CONFIG.DATA_START_ROW; row <= CONFIG.DATA_END_ROW; row++) {
    const ticker  = sheet.getRange(row, CONFIG.COL_TICKER).getValue();
    const status  = sheet.getRange(row, CONFIG.COL_STATUS).getValue();
    const target  = parseFloat(sheet.getRange(row, CONFIG.COL_TARGET).getValue()) || 0;
    const current = parseFloat(sheet.getRange(row, CONFIG.COL_CURRENT).getValue()) || 0;

    if (!ticker || typeof ticker !== "string" || ticker.trim() === "") continue;
    if (status !== CONFIG.TRIGGER_KEYWORD) continue;
    if (target <= 0 || current <= 0) continue;

    const diff    = current - target;
    const diffPct = ((diff / target) * 100);

    alerts.push({
      ticker  : ticker.trim(),
      target  : target.toFixed(2),
      current : current.toFixed(2),
      diff    : (diff >= 0 ? "+" : "") + diff.toFixed(2),
      diffPct : (diffPct >= 0 ? "+" : "") + diffPct.toFixed(1) + "%",
      isBelowTarget : diff < 0,           // ราคาต่ำกว่าเป้า = โอกาสซื้อ
    });
  }
  return alerts;
}

// ═════════════════════════════════════════════════════════════════
// สร้าง Flex Message Object
// ═════════════════════════════════════════════════════════════════
function buildFlexMessage(alerts) {
  const now      = new Date();
  const thNow    = new Date(now.toLocaleString("en-US", { timeZone: "Asia/Bangkok" }));
  const dateStr  = Utilities.formatDate(thNow, "Asia/Bangkok", "dd MMM yyyy");
  const timeStr  = Utilities.formatDate(thNow, "Asia/Bangkok", "HH:mm") + " ICT";
  const countTxt = `${alerts.length} หุ้น`;

  // สร้าง card component สำหรับแต่ละหุ้น
  const stockCards = [];
  alerts.forEach((a, idx) => {
    const accentColor = a.isBelowTarget ? CONFIG.COLOR_BUY : CONFIG.COLOR_WATCH;
    const tagLabel    = a.isBelowTarget ? "BUY ZONE 🟢" : "WATCH 🟡";
    const arrowIcon   = a.isBelowTarget ? "▼" : "▲";

    // เพิ่ม separator ระหว่างการ์ด (ยกเว้นอันแรก)
    if (idx > 0) {
      stockCards.push({ type: "separator", margin: "md", color: CONFIG.COLOR_SEPARATOR });
    }

    stockCards.push({
      type   : "box",
      layout : "vertical",
      margin : idx === 0 ? "none" : "md",
      contents: [
        // Row 1: Ticker + Tag
        {
          type   : "box",
          layout : "horizontal",
          contents: [
            {
              type   : "text",
              text   : a.ticker,
              weight : "bold",
              size   : "lg",
              color  : CONFIG.COLOR_TEXT_LIGHT,
              flex   : 1,
            },
            {
              type            : "box",
              layout          : "vertical",
              backgroundColor : accentColor + "22",  // 13% opacity
              paddingAll      : "4px",
              cornerRadius    : "4px",
              contents: [{
                type  : "text",
                text  : tagLabel,
                size  : "xxs",
                color : accentColor,
                weight: "bold",
              }]
            }
          ]
        },
        // Row 2: ราคาปัจจุบัน + % diff
        {
          type   : "box",
          layout : "horizontal",
          margin : "sm",
          contents: [
            {
              type  : "text",
              text  : `$${a.current}`,
              size  : "xl",
              weight: "bold",
              color : accentColor,
              flex  : 1,
            },
            {
              type  : "text",
              text  : `${arrowIcon} ${a.diffPct}`,
              size  : "sm",
              color : accentColor,
              align : "end",
              gravity: "bottom",
            }
          ]
        },
        // Row 3: ราคาเป้าหมาย + ส่วนต่าง
        {
          type   : "box",
          layout : "horizontal",
          margin : "xs",
          contents: [
            {
              type  : "text",
              text  : `ราคาที่รอ $${a.target}`,
              size  : "xs",
              color : CONFIG.COLOR_TEXT_GRAY,
              flex  : 1,
            },
            {
              type  : "text",
              text  : `ต่าง ${a.diff}`,
              size  : "xs",
              color : CONFIG.COLOR_TEXT_GRAY,
              align : "end",
            }
          ]
        }
      ]
    });
  });

  // ── Header block ──────────────────────────────────────────────
  const header = {
    type          : "box",
    layout        : "vertical",
    backgroundColor: CONFIG.COLOR_HEADER_BG,
    paddingAll    : "20px",
    contents: [
      // Icon + Title row
      {
        type   : "box",
        layout : "horizontal",
        contents: [
          {
            type  : "text",
            text  : "📊",
            size  : "xl",
            flex  : 0,
            margin: "none",
          },
          {
            type  : "text",
            text  : " Stock Alert",
            weight: "bold",
            size  : "xl",
            color : CONFIG.COLOR_TEXT_LIGHT,
            margin: "sm",
          }
        ]
      },
      // Subtitle
      {
        type  : "text",
        text  : "ราคาใกล้เคียงเป้าหมายแล้ว",
        size  : "sm",
        color : CONFIG.COLOR_ACCENT,
        margin: "xs",
      },
      // Date + Time
      {
        type   : "box",
        layout : "horizontal",
        margin : "md",
        contents: [
          {
            type : "text",
            text : `📅 ${dateStr}`,
            size : "xs",
            color: CONFIG.COLOR_TEXT_GRAY,
            flex : 1,
          },
          {
            type : "text",
            text : `🕐 ${timeStr}`,
            size : "xs",
            color: CONFIG.COLOR_TEXT_GRAY,
            align: "end",
          }
        ]
      }
    ]
  };

  // ── Body block ────────────────────────────────────────────────
  const body = {
    type          : "box",
    layout        : "vertical",
    backgroundColor: CONFIG.COLOR_CARD_BG,
    paddingAll    : "16px",
    spacing       : "none",
    contents      : [
      // Summary badge
      {
        type   : "box",
        layout : "horizontal",
        backgroundColor: CONFIG.COLOR_ACCENT + "15",
        paddingAll    : "8px",
        cornerRadius  : "6px",
        margin        : "none",
        contents: [
          {
            type  : "text",
            text  : "🔔 พบหุ้นที่น่าสนใจ",
            size  : "sm",
            color : CONFIG.COLOR_ACCENT,
            weight: "bold",
            flex  : 1,
          },
          {
            type  : "text",
            text  : countTxt,
            size  : "sm",
            color : CONFIG.COLOR_ACCENT,
            weight: "bold",
            align : "end",
          }
        ]
      },
      // Separator
      { type: "separator", margin: "md", color: CONFIG.COLOR_SEPARATOR },
      // Stock cards
      {
        type   : "box",
        layout : "vertical",
        margin : "md",
        spacing: "none",
        contents: stockCards,
      }
    ]
  };

  // ── Footer block ──────────────────────────────────────────────
  const footer = {
    type          : "box",
    layout        : "vertical",
    backgroundColor: CONFIG.COLOR_HEADER_BG,
    paddingAll    : "12px",
    contents: [
      { type: "separator", color: CONFIG.COLOR_SEPARATOR },
      {
        type   : "box",
        layout : "horizontal",
        margin : "sm",
        contents: [
          {
            type : "text",
            text : "🟢 BUY ZONE = ราคาต่ำกว่าเป้า",
            size : "xxs",
            color: CONFIG.COLOR_TEXT_GRAY,
            flex : 1,
            wrap : true,
          },
          {
            type : "text",
            text : "🟡 WATCH = ราคาสูงกว่าเป้าเล็กน้อย",
            size : "xxs",
            color: CONFIG.COLOR_TEXT_GRAY,
            flex : 1,
            wrap : true,
            align: "end",
          }
        ]
      },
      {
        type  : "text",
        text  : "⚠️ ข้อมูลจาก Google Sheet — ไม่ใช่คำแนะนำการลงทุน",
        size  : "xxs",
        color : CONFIG.COLOR_TEXT_GRAY,
        margin: "xs",
        align : "center",
        wrap  : true,
      }
    ]
  };

  // ── รวม Bubble ────────────────────────────────────────────────
  const bubble = {
    type   : "bubble",
    size   : "mega",
    header : header,
    body   : body,
    footer : footer,
    styles : {
      header: { backgroundColor: CONFIG.COLOR_HEADER_BG },
      body  : { backgroundColor: CONFIG.COLOR_CARD_BG },
      footer: { backgroundColor: CONFIG.COLOR_HEADER_BG },
    }
  };

  return {
    type    : "flex",
    altText : `🔔 Stock Alert: ${alerts.map(a => a.ticker).join(", ")} ราคาใกล้เคียงแล้ว`,
    contents: bubble,
  };
}

// ═════════════════════════════════════════════════════════════════
// ส่ง LINE Messaging API (Push Message)
// ═════════════════════════════════════════════════════════════════
function sendLineMessage(flexMessage) {
  const url     = "https://api.line.me/v2/bot/message/push";
  const payload = {
    to      : CONFIG.LINE_TARGET_ID,
    messages: [flexMessage],
  };

  const options = {
    method          : "post",
    contentType     : "application/json",
    headers         : {
      Authorization : "Bearer " + CONFIG.LINE_CHANNEL_TOKEN,
    },
    payload         : JSON.stringify(payload),
    muteHttpExceptions: true,
  };

  try {
    const resp = UrlFetchApp.fetch(url, options);
    const code = resp.getResponseCode();
    const body = JSON.parse(resp.getContentText());

    if (code === 200) {
      Logger.log("✅ ส่ง LINE Flex Message สำเร็จ");
    } else {
      Logger.log(`❌ LINE API Error ${code}: ${JSON.stringify(body)}`);
    }
  } catch (e) {
    Logger.log(`❌ Exception: ${e.message}`);
  }
}

// ═════════════════════════════════════════════════════════════════
// ตั้ง Trigger อัตโนมัติ — รันครั้งเดียวตอนติดตั้ง
// เช็คทุก 30 นาที (ประหยัด quota LINE)
// ═════════════════════════════════════════════════════════════════
function setupTrigger() {
  // ลบ trigger เก่า
  ScriptApp.getProjectTriggers().forEach(t => {
    if (t.getHandlerFunction() === "checkAndNotify") {
      ScriptApp.deleteTrigger(t);
    }
  });

  // ตั้งใหม่: ทุก 2 ชั่วโมง
  ScriptApp.newTrigger("checkAndNotify")
    .timeBased()
    .everyHours(2)
    .create();

  Logger.log("✅ Trigger ตั้งแล้ว: checkAndNotify ทุก 2 ชั่วโมง");
  SpreadsheetApp.getUi().alert(
    "✅ ติดตั้ง Trigger สำเร็จ!\n\n" +
    "ระบบจะรันทุก 2 ชั่วโมง\n" +
    "แต่ส่งแจ้งเตือนเฉพาะช่วงตลาดสหรัฐเปิด\n(20:30–03:00 น. เวลาไทย)"
  );
}

// ═════════════════════════════════════════════════════════════════
// ทดสอบส่งข้อความ (ไม่เช็คเวลาตลาด)
// ═════════════════════════════════════════════════════════════════
function testSendNow() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet()
                              .getSheetByName(CONFIG.SHEET_NAME);
  if (!sheet) { Logger.log("❌ ไม่พบ Sheet"); return; }

  const alerts = collectAlerts(sheet);
  if (alerts.length === 0) {
    Logger.log("⚠️ ไม่มีหุ้นที่ status = ราคาใกล้เคียงแล้ว");
    return;
  }

  const flexMessage = buildFlexMessage(alerts);
  sendLineMessage(flexMessage);
}

function testMarketOpenAlert() {
  marketOpenAlert();
}
// ╔══════════════════════════════════════════════════════════════╗
// ║   PRICERADAR — โค้ดเพิ่มเติม (เพิ่มต่อท้ายโค้ดเดิม)         ║
// ║   1. แจ้งเตือนตลาดเปิด: หุ้นขึ้น/ลงเกิน 3%                  ║
// ║   2. กัน spam: ไม่แจ้งซ้ำภายใน 1 วัน                        ║
// ╚══════════════════════════════════════════════════════════════╝

// ═════════════════════════════════════════════════════════════════
// [ส่วนที่ 1] แจ้งเตือนตลาดเปิด — หุ้นขึ้น/ลงเกิน 3%
// รันครั้งเดียวตอนตลาดเปิด (ประมาณ 20:35 น. ไทย)
// ═════════════════════════════════════════════════════════════════
function marketOpenAlert() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet()
                              .getSheetByName(CONFIG.SHEET_NAME);
  if (!sheet) return;

  const movers = [];

  for (let row = CONFIG.DATA_START_ROW; row <= CONFIG.DATA_END_ROW; row++) {
    const ticker  = sheet.getRange(row, CONFIG.COL_TICKER).getValue();
    const current = parseFloat(sheet.getRange(row, CONFIG.COL_CURRENT).getValue()) || 0;

    // คอลัม E = ราคาปิดวันก่อน (ต้องมีใน Sheet)
    // ถ้าไม่มี ให้ใช้ COL_TARGET แทนชั่วคราว
    const prevClose = parseFloat(sheet.getRange(row, 5).getValue()) || 0;

    if (!ticker || typeof ticker !== "string" || ticker.trim() === "") continue;
    if (current <= 0 || prevClose <= 0) continue;

    const changePct = ((current - prevClose) / prevClose) * 100;

    if (Math.abs(changePct) >= 3) {
      movers.push({
        ticker    : ticker.trim(),
        current   : current.toFixed(2),
        prevClose : prevClose.toFixed(2),
        changePct : changePct,
        changeStr : (changePct >= 0 ? "+" : "") + changePct.toFixed(2) + "%",
        isUp      : changePct >= 0,
      });
    }
  }

  if (movers.length === 0) {
    Logger.log("ไม่มีหุ้นขึ้น/ลงเกิน 3% วันนี้");
    return;
  }

  // แยกขึ้น/ลง เรียงจากมากไปน้อย เอาแค่ 3 อันดับ
  const gainers = movers.filter(m => m.isUp)
                        .sort((a,b) => b.changePct - a.changePct)
                        .slice(0, 3);
  const losers  = movers.filter(m => !m.isUp)
                        .sort((a,b) => a.changePct - b.changePct)
                        .slice(0, 3);

  const flexMsg = buildMoverFlexMessage(gainers, losers);
  sendLineMessage(flexMsg);
  Logger.log(`📨 ส่ง Market Open Alert: ขึ้น ${gainers.length} / ลง ${losers.length} ตัว`);
}

// ─────────────────────────────────────────────────────────────────
// สร้าง Flex Message สำหรับ Market Movers
// ─────────────────────────────────────────────────────────────────
function buildMoverFlexMessage(gainers, losers) {
  const now     = new Date();
  const dateStr = Utilities.formatDate(now, "Asia/Bangkok", "dd MMM yyyy");
  const timeStr = Utilities.formatDate(now, "Asia/Bangkok", "HH:mm") + " ICT";

  function moverRow(m) {
    const color = m.isUp ? "#00C853" : "#E24B4A";
    const arrow = m.isUp ? "▲" : "▼";
    return {
      type   : "box",
      layout : "horizontal",
      paddingTop: "6px",
      paddingBottom: "6px",
      contents: [
        { type:"text", text: m.ticker,    size:"sm",  color:"#FFFFFF", weight:"bold", flex:2 },
        { type:"text", text: `$${m.current}`, size:"sm", color:"#8B9BB4", flex:2, align:"center" },
        { type:"text", text: `${arrow} ${m.changeStr}`, size:"sm", color:color, weight:"bold", flex:2, align:"end" },
      ]
    };
  }

  function section(title, color, items) {
    if (items.length === 0) return [];
    const rows = items.map(moverRow);
    return [
      {
        type: "box", layout:"horizontal",
        backgroundColor: color + "22",
        paddingAll:"6px", cornerRadius:"4px",
        contents:[{ type:"text", text: title, size:"xs", color: color, weight:"bold" }]
      },
      // header row
      {
        type:"box", layout:"horizontal", margin:"sm",
        contents:[
          { type:"text", text:"หุ้น",      size:"xxs", color:"#3a5a70", flex:2 },
          { type:"text", text:"ราคา",      size:"xxs", color:"#3a5a70", flex:2, align:"center" },
          { type:"text", text:"เปลี่ยน",   size:"xxs", color:"#3a5a70", flex:2, align:"end" },
        ]
      },
      ...rows,
    ];
  }

  const bodyContents = [
    ...section("▲  TOP GAINERS  (+3% ขึ้นไป)", "#00C853", gainers),
    gainers.length > 0 && losers.length > 0
      ? { type:"separator", margin:"md", color:"#1E2A45" }
      : null,
    ...section("▼  TOP LOSERS  (-3% ลงไป)", "#E24B4A", losers),
  ].filter(Boolean);

  const bubble = {
    type  : "bubble",
    size  : "mega",
    header: {
      type: "box", layout:"vertical",
      backgroundColor: "#0A0A2E", paddingAll:"16px",
      contents:[
        {
          type:"box", layout:"horizontal",
          contents:[
            { type:"text", text:"🔔", size:"lg", flex:0 },
            { type:"text", text:" Market Open Alert", weight:"bold", size:"lg", color:"#FFFFFF", margin:"sm" },
          ]
        },
        { type:"text", text:"หุ้นขึ้น/ลงเกิน 3% วันนี้", size:"sm", color:"#00D4AA", margin:"xs" },
        {
          type:"box", layout:"horizontal", margin:"md",
          contents:[
            { type:"text", text:`📅 ${dateStr}`, size:"xs", color:"#4a5a70", flex:1 },
            { type:"text", text:`🕐 ${timeStr}`, size:"xs", color:"#4a5a70", align:"end" },
          ]
        }
      ]
    },
    body: {
      type:"box", layout:"vertical",
      backgroundColor:"#0D1B2A", paddingAll:"14px",
      spacing:"sm",
      contents: bodyContents,
    },
    footer: {
      type:"box", layout:"vertical",
      backgroundColor:"#0A0A2E", paddingAll:"10px",
      contents:[{
        type:"text",
        text:"⚠️ ข้อมูลจาก Google Sheet — ไม่ใช่คำแนะนำการลงทุน",
        size:"xxs", color:"#3a5a70", align:"center", wrap:true
      }]
    },
    styles:{
      header:{ backgroundColor:"#0A0A2E" },
      body  :{ backgroundColor:"#0D1B2A" },
      footer:{ backgroundColor:"#0A0A2E" },
    }
  };

  return {
    type    : "flex",
    altText : `🔔 Market Open Alert: ${gainers.length} ขึ้น / ${losers.length} ลง เกิน 3%`,
    contents: bubble,
  };
}


// ═════════════════════════════════════════════════════════════════
// [ส่วนที่ 2] ระบบกัน spam — ไม่แจ้งซ้ำภายใน 1 วัน
// ยกเว้น: ราคาปัจจุบันเปลี่ยนเกิน ±1% จากราคาเป้าตอนที่แจ้งครั้งล่าสุด
// ═════════════════════════════════════════════════════════════════

// เก็บประวัติแจ้งเตือนใน PropertiesService (persistent storage ของ Apps Script)
// format: { "TICKER": { date: "2024-05-04", priceAtAlert: 123.45 } }

function getAlertHistory() {
  const raw = PropertiesService.getScriptProperties().getProperty("ALERT_HISTORY");
  return raw ? JSON.parse(raw) : {};
}

function saveAlertHistory(history) {
  PropertiesService.getScriptProperties()
    .setProperty("ALERT_HISTORY", JSON.stringify(history));
}

function shouldAlert(ticker, currentPrice, targetPrice) {
  const history = getAlertHistory();
  const today   = Utilities.formatDate(new Date(), "Asia/Bangkok", "yyyy-MM-dd");
  const record  = history[ticker];

  // ยังไม่เคยแจ้งเลย → แจ้งได้
  if (!record) return true;

  // เป็นวันใหม่แล้ว → แจ้งได้
  if (record.date !== today) return true;

  // วันเดิม — เช็คว่าราคาเปลี่ยนจากครั้งที่แจ้งเกิน 1% ของราคาเป้าไหม
  const threshold = targetPrice * 0.01;
  const priceDiff = Math.abs(currentPrice - record.priceAtAlert);

  return priceDiff >= threshold;
}

function markAlerted(ticker, currentPrice) {
  const history = getAlertHistory();
  const today   = Utilities.formatDate(new Date(), "Asia/Bangkok", "yyyy-MM-dd");
  history[ticker] = { date: today, priceAtAlert: currentPrice };
  saveAlertHistory(history);
}

// ─────────────────────────────────────────────────────────────────
// แก้ฟังก์ชัน collectAlerts เดิม — เพิ่ม dedup เข้าไป
// คัดลอกฟังก์ชันนี้ไป "แทนที่" collectAlerts เดิมในโค้ดหลัก
// ─────────────────────────────────────────────────────────────────
function collectAlertsWithDedup(sheet) {
  const alerts = [];

  for (let row = CONFIG.DATA_START_ROW; row <= CONFIG.DATA_END_ROW; row++) {
    const ticker  = sheet.getRange(row, CONFIG.COL_TICKER).getValue();
    const status  = sheet.getRange(row, CONFIG.COL_STATUS).getValue();
    const target  = parseFloat(sheet.getRange(row, CONFIG.COL_TARGET).getValue()) || 0;
    const current = parseFloat(sheet.getRange(row, CONFIG.COL_CURRENT).getValue()) || 0;

    if (!ticker || typeof ticker !== "string" || ticker.trim() === "") continue;
    if (status !== CONFIG.TRIGGER_KEYWORD) continue;
    if (target <= 0 || current <= 0) continue;

    // ✅ เช็ค dedup ก่อน
    if (!shouldAlert(ticker.trim(), current, target)) {
      Logger.log(`⏭ ข้าม ${ticker.trim()} — แจ้งไปแล้ววันนี้ และราคาไม่เปลี่ยนเกิน 1% ของเป้า`);
      continue;
    }

    const diff    = current - target;
    const diffPct = ((diff / target) * 100);

    alerts.push({
      ticker  : ticker.trim(),
      target  : target.toFixed(2),
      current : current.toFixed(2),
      diff    : (diff >= 0 ? "+" : "") + diff.toFixed(2),
      diffPct : (diffPct >= 0 ? "+" : "") + diffPct.toFixed(1) + "%",
      isBelowTarget: diff < 0,
    });

    // บันทึกว่าแจ้งแล้ว
    markAlerted(ticker.trim(), current);
  }

  return alerts;
}


// ═════════════════════════════════════════════════════════════════
// [ส่วนที่ 3] ตั้ง Trigger เพิ่ม: marketOpenAlert ทุกวันทำการ 20:35
// รันฟังก์ชันนี้ครั้งเดียว แทน setupTrigger เดิม
// ═════════════════════════════════════════════════════════════════
function setupAllTriggers() {
  // ลบ trigger เก่าทั้งหมด
  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));

  // Trigger 1: checkAndNotify ทุก 2 ชั่วโมง (เดิม)
  ScriptApp.newTrigger("checkAndNotify")
    .timeBased()
    .everyHours(2)
    .create();

  // Trigger 2: marketOpenAlert ทุกวัน 20:30–21:00 น. ไทย
  ScriptApp.newTrigger("marketOpenAlert")
    .timeBased()
    .everyDays(1)
    .atHour(20)        // 20:00 ตามเวลาไทย
    .nearMinute(35)
    .create();

  Logger.log("✅ ตั้ง Trigger ทั้งหมดเรียบร้อย");
}


// ═════════════════════════════════════════════════════════════════
// หมายเหตุ: สิ่งที่ต้องแก้ในโค้ดเดิมด้วยตัวเอง
// ─────────────────────────────────────────────────────────────────
// 1. ในฟังก์ชัน checkAndNotify() บรรทัดที่เรียก collectAlerts(sheet)
//    ให้เปลี่ยนเป็น collectAlertsWithDedup(sheet)
//
// 2. Sheet ต้องมีคอลัม E = "ราคาปิดวันก่อน" สำหรับ marketOpenAlert
//    ถ้าไม่มี ฟังก์ชันนี้จะข้ามหุ้นทั้งหมด (current หรือ prevClose = 0)
//
// 3. รัน setupAllTriggers() แทน setupTrigger() เดิม
// ═════════════════════════════════════════════════════════════════
// ═════════════════════════════════════════════════════════════════
// เพิ่มเมนูใน Google Sheet
// ═════════════════════════════════════════════════════════════════
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu("📊 Stock Alert")
    .addItem("🔔 ส่งแจ้งเตือนตอนนี้ (บังคับส่ง)", "testSendNow")
    .addSeparator()
    .addItem("⚙️ ติดตั้ง Trigger (ทุก 2 ชั่วโมง)", "setupTrigger")
    .addToUi();
}

// ╔══════════════════════════════════════════════════════════════╗
// ║   PortRadar — Code.gs                                        ║
// ║   วางไฟล์นี้ใน Google Apps Script แทนที่ Code.gs เดิม       ║
// ╚══════════════════════════════════════════════════════════════╝

// ══ CONFIG — ชื่อ Tab และ Cell ══════════════════════════════════
const CFG = {
  TAB_OVERVIEW  : 'ภาพรวม',
  TAB_US        : 'หุ้นสหรัฐ',
  TAB_PLAN      : 'แผนการลงทุน',
  TAB_DIVIDEND  : 'ติดตามปันผล',
  TAB_THAI      : 'หุ้นไทย',
  TAB_FUND      : 'กองทุนรวม',
  TAB_CRYPTO    : 'คริปโต',
  TAB_CASH      : 'เงินสด/ทอง',

  // tab ภาพรวม
  OV_TOTAL_CELL : 'E4',   // มูลค่าพอร์ตรวมทั้งหมด
  OV_COST_CELL  : 'E5',   // ต้นทุนรวมทั้งหมด
  OV_FX_CELL    : 'E1',   // อัตราแลกเปลี่ยน USD/THB

  // tab หุ้นสหรัฐ (คอลัมน์ 0-based)
  US_COL_TICKER  : 2,   // C — ชื่อหุ้น
  US_COL_SECTOR  : 13,  // N — Sector
  US_COL_PRICE   : 5,   // F — ราคาปัจจุบัน
  US_COL_VALUE   : 6,   // G — มูลค่าตอนนี้
  US_COL_COST    : 7,   // H — มูลค่าต้นทุน
  US_COL_PNL     : 8,   // I — กำไร/ขาดทุน
  US_COL_PNL_PCT : 9,   // J — กำไร/ขาดทุน%
  US_COL_CHG_PCT : 14,  // O — % เปลี่ยนแปลงวันนี้ (GOOGLEFINANCE)
  US_DATA_START  : 2,   // แถว index 2 = แถวที่ 3 (ข้ามหัว 2 แถว)

  // tab แผนการลงทุน
  PLAN_COL_STATUS : 1,
  PLAN_NEAR_TEXT  : 'ราคาใกล้เคียงแล้ว',
  PLAN_DATA_START : 2,
};

// ══ SERVE WEB APP ════════════════════════════════════════════════
function doGet() {
  return HtmlService.createHtmlOutputFromFile('index')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
    .setTitle('PortRadar');
}

// ══ DASHBOARD DATA ═══════════════════════════════════════════════
function getDashboardData() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  // ─ FX Rate ─
  const fxRate = getFxRate(ss);

  // ─ มูลค่าพอร์ตรวม และ กำไร/ขาดทุนรวม ─
  const ovSh      = ss.getSheetByName(CFG.TAB_OVERVIEW);
  const totalValue = ovSh ? (parseFloat(ovSh.getRange(CFG.OV_TOTAL_CELL).getValue()) || 0) : 0;
  const totalCost  = ovSh ? (parseFloat(ovSh.getRange(CFG.OV_COST_CELL).getValue())  || 0) : 0;
  const totalPnl   = totalValue - totalCost;
  const totalPnlPct = totalCost > 0 ? (totalPnl / totalCost * 100) : 0;

  // ─ หุ้น US ─
  const usResult = getUSData(ss, totalValue);

  // ─ สัดส่วนสินทรัพย์ ─
  const allocation = getAllocation(ss, totalValue);

  // ─ เงินปันผลปีนี้ ─
  const divThisYear = getDivThisYear(ss);

  // ─ ราคาใกล้เป้า ─
  const nearTarget = getNearTarget(ss);

  return {
    fxRate,
    totalValue,
    totalCost,
    totalPnl,
    totalPnlPct,
    allocation,
    usValue     : usResult.totalValue,
    usCount     : usResult.count,
    sectorCount : usResult.sectorCount,
    divThisYear,
    nearTarget,
    movers      : usResult.movers,
  };
}

// ══ US STOCKS ════════════════════════════════════════════════════
function getUSData(ss, totalPortValue) {
  const sh = ss.getSheetByName(CFG.TAB_US);
  if (!sh) return { totalValue:0, count:0, sectorCount:0, movers:[] };

  const data = sh.getDataRange().getValues();
  const rows = data.slice(CFG.US_DATA_START)
    .filter(r => r[CFG.US_COL_TICKER] && String(r[CFG.US_COL_TICKER]).trim() !== '');

  let totalValue = 0;
  const sectors  = new Set();
  const movers   = [];

  rows.forEach(r => {
    const ticker  = String(r[CFG.US_COL_TICKER]).trim();
    const price   = parseFloat(r[CFG.US_COL_PRICE])   || 0;
    const value   = parseFloat(r[CFG.US_COL_VALUE])   || 0;
    const chgPct  = parseFloat(r[CFG.US_COL_CHG_PCT]) || 0;  // col O
    const sector  = String(r[CFG.US_COL_SECTOR] || '');

    totalValue += value;
    if (sector) sectors.add(sector);

    // เก็บ movers เฉพาะที่มี % วันนี้
    if (Math.abs(chgPct) > 0) {
      movers.push({ ticker, sector, price, chgPct: chgPct * 100 });
    }
  });

  // เรียงตาม |%| มากสุด เอา 5 อันดับ
  movers.sort((a, b) => Math.abs(b.chgPct) - Math.abs(a.chgPct));

  return {
    totalValue,
    count       : rows.length,
    sectorCount : sectors.size,
    movers      : movers.slice(0, 5),
  };
}

// ══ ALLOCATION ═══════════════════════════════════════════════════
function getAllocation(ss, totalValue) {
  if (totalValue <= 0) return [
    {pct:0},{pct:0},{pct:0},{pct:0},{pct:0}
  ];

  const tabs = [CFG.TAB_US, CFG.TAB_THAI, CFG.TAB_FUND, CFG.TAB_CRYPTO, CFG.TAB_CASH];
  return tabs.map(tabName => {
    try {
      const sh   = ss.getSheetByName(tabName);
      if (!sh) return { pct: 0 };
      const data = sh.getDataRange().getValues();
      const val  = data.slice(CFG.US_DATA_START)
        .reduce((sum, r) => sum + (parseFloat(r[CFG.US_COL_VALUE]) || 0), 0);
      return { pct: Math.round(val / totalValue * 100) };
    } catch(e) {
      return { pct: 0 };
    }
  });
}

// ══ DIVIDEND ═════════════════════════════════════════════════════
function getDivThisYear(ss) {
  try {
    const year = new Date().getFullYear(); // ปีปัจจุบัน (เช่น 2026)
    const sh   = ss.getSheetByName(CFG.TAB_DIVIDEND);
    if (!sh) return 0;
    
    const data = sh.getDataRange().getValues();
    let total  = 0;
    let currentYearInSection = null; // ตัวแปรคอยจำว่าตอนนี้ลูปวิ่งอยู่ในบล็อกปีไหน

    data.forEach(row => {
      const label = String(row[0] || '').trim();
      
      // 1. ตรวจสอบว่าเป็นแถวหัวข้อปีหรือไม่ (ตัวเลข 4 หลัก เช่น 2024, 2025, 2026)
      if (/^\d{4}$/.test(label)) {
        currentYearInSection = parseInt(label, 10);
        return; // เป็นแถวหัวข้อปี ให้ข้ามไปอ่านแถวเดือนถัดไป
      }

      // 2. ตรวจสอบว่าเป็นแถวของเดือนหลักหรือไม่
      const isMonthRow = [
        'มกราคม','กุมภาพันธ์','มีนาคม','เมษายน','พฤษภาคม','มิถุนายน',
        'กรกฎาคม','สิงหาคม','กันยายน','ตุลาคม','พฤศจิกายน','ธันวาคม'
      ].some(m => label.includes(m));

      // 3. คำนวณยอดเฉพาะแถวเดือนที่อยู่ภายใต้บล็อกปีปัจจุบันเท่านั้น
      if (isMonthRow && currentYearInSection === year) {
        const lastCol = row[row.length - 1]; // คอลัมน์ "รวมทั้งปี/รวมต่อเดือน"
        
        // ลบเครื่องหมายสกุลเงิน $ และคอมมาออกเพื่อให้เป็นตัวเลขล้วน
        const cleanVal = String(lastCol || '').replace(/[^0-9.]/g, '');
        total += parseFloat(cleanVal) || 0;
      }
    });

    return total;
  } catch(e) {
    Logger.log('getDivThisYear error: ' + e.message);
    return 0;
  }
}

// ══ NEAR TARGET ══════════════════════════════════════════════════
function getNearTarget(ss) {
  try {
    const sh   = ss.getSheetByName(CFG.TAB_PLAN);
    if (!sh) return 0;
    const data = sh.getDataRange().getValues();
    return data.slice(CFG.PLAN_DATA_START)
      .filter(r => String(r[CFG.PLAN_COL_STATUS]).trim() === CFG.PLAN_NEAR_TEXT)
      .length;
  } catch(e) { return 0; }
}

// ══ FX RATE ══════════════════════════════════════════════════════
function getFxRate(ss) {
  try {
    const sh = ss.getSheetByName(CFG.TAB_OVERVIEW);
    return parseFloat(sh.getRange(CFG.OV_FX_CELL).getValue()) || 34.20;
  } catch(e) { return 34.20; }
}

// ══ WRITE FUNCTIONS (สำหรับหน้าอื่น ใช้ต่อได้) ══════════════════

// บันทึกเงินปันผล — เขียนทับใน tab ติดตามปันผล
function saveDividend(ticker, month, year, amount) {
  try {
    const sh   = ss_get().getSheetByName(CFG.TAB_DIVIDEND);
    const data = sh.getDataRange().getValues();
    const MONTHS = ['มกราคม','กุมภาพันธ์','มีนาคม','เมษายน','พฤษภาคม','มิถุนายน',
                    'กรกฎาคม','สิงหาคม','กันยายน','ตุลาคม','พฤศจิกายน','ธันวาคม'];

    // หาคอลัมน์ ticker
    const headerRow = data[0];
    const colIdx = headerRow.findIndex(h => String(h).trim() === ticker.trim());
    if (colIdx < 0) return { ok: false, msg: 'ไม่พบหุ้น: ' + ticker };

    // หาแถวที่ตรงกับ เดือน + ปี
    let targetRow = -1;
    let inTargetYear = false;

    for (let i = 0; i < data.length; i++) {
      const label = String(data[i][0] || '');
      if (label.includes(String(year))) inTargetYear = true;
      if (inTargetYear && label.includes(MONTHS[month - 1])) {
        targetRow = i;
        break;
      }
      // ถ้าเจอปีถัดไปหยุด
      if (inTargetYear && label.includes(String(year + 1))) break;
    }

    if (targetRow < 0) return { ok: false, msg: `ไม่พบแถว ${MONTHS[month-1]} ${year}` };

    // เขียนทับ
    sh.getRange(targetRow + 1, colIdx + 1).setValue(amount);
    return { ok: true };

  } catch(e) {
    return { ok: false, msg: e.message };
  }
}

// บันทึกเงินสด/ทอง
function saveCashGold(cashTHB, goldTHB) {
  try {
    const sh = ss_get().getSheetByName(CFG.TAB_CASH);
    // ปรับ cell ให้ตรงกับ Sheet จริง
    sh.getRange('B2').setValue(cashTHB);
    sh.getRange('B3').setValue(goldTHB);
    return { ok: true };
  } catch(e) {
    return { ok: false, msg: e.message };
  }
}

function ss_get() {
  return SpreadsheetApp.getActiveSpreadsheet();
}
