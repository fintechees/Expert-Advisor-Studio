// Crowd mood: AssetFeed sentiment index of the chart's asset, 0 bearish to 100 bullish
// AssetFeed (https://assetfeed.com) counts how often an asset is talked about and scores how bullish the posts are.
// Needs an AssetFeed API key (a free key is enough to try it): https://assetfeed.com/api
// Guide: assetfeed_attention_guide.txt
//
// Disclaimer: we are not affiliated with Fintechee; AssetFeed data is informational, not investment advice.

registerIndicator("assetfeed_mood", "Crowd mood: AssetFeed sentiment index of the chart's asset, 0 bearish to 100 bullish(v1.00)", function (context) {
  var af = window.assetfeedAttention
  if (typeof af == "undefined") return // Init() has not run
  var times = getDataInput(context, 0)
  var out = getDataOutput(context, "mood")
  var neutral = getDataOutput(context, "neutral")

  var chartHandle = getChartHandleByContext(context)
  var state = af.charts && af.charts[chartHandle + "-mood"]
  var entry = state ? af.entries[state.key] : null
  var values = af.valuesForBars(times, entry ? entry.map : {}, "mood")

  // The data arrives after the indicator starts, and the numbers of past bars can change when it does,
  // so every tick rewrites all bars. The work is one lookup per bar.
  for (var i = 0; i < values.length; i++) {
    out[i] = values[i]
  }
  for (var j = 0; j < values.length; j++) {
    neutral[j] = 50
  }
},
[{
  name: "apiKey",
  value: "",
  required: true,
  type: PARAMETER_TYPE.STRING,
  range: null
}, {
  name: "assetClass",
  value: "crypto",
  required: true,
  type: PARAMETER_TYPE.STRING,
  range: null
}, {
  name: "identifier",
  value: "",
  required: false,
  type: PARAMETER_TYPE.STRING,
  range: null
}, {
  name: "days",
  value: 30,
  required: true,
  type: PARAMETER_TYPE.INTEGER,
  range: [7, 90]
}, {
  name: "refreshHours",
  value: 6,
  required: false,
  type: PARAMETER_TYPE.INTEGER,
  range: [1, 24]
}],
[{
  name: DATA_NAME.TIME,
  index: 0
}],
[{
  name: "mood",
  visible: true,
  renderType: RENDER_TYPE.LINE,
  color: "orange"
}, {
  name: "neutral",
  visible: true,
  renderType: RENDER_TYPE.DASHARRAY,
  color: "#AAAAAA"
}],
WHERE_TO_RENDER.SEPARATE_WINDOW,
function (context) { // Init()

  // Shared by assetfeed_mentions and assetfeed_mood: one loader, one request per kind, one cache.
  if (typeof window.assetfeedAttention == "undefined") {
    window.assetfeedAttention = {
      apiBase: "https://api.assetfeed.com/api/v2",
      defaultRefreshHours: 6, // the numbers are per day, so a few hours between requests is plenty
      allowedDays: [7, 30, 90],
      quotes: ["USDT", "USDC", "USD", "BUSD", "FDUSD", "TUSD", "DAI", "EUR", "GBP", "JPY", "BTC", "ETH", "BNB"],
      entries: {},
      // "BTC/USDT", "BTCUSDT" and "BTCUSD" give BTC; "ETH/BTC" gives ETH.
      coinFromSymbol: function (symbolName) {
        var s = String(symbolName || "").trim().toUpperCase()
        if (s == "") return null
        if (s.indexOf("/") >= 0) {
          var base = s.split("/")[0].trim()
          return base == "" ? null : base
        }
        var quotes = this.quotes.slice().sort(function (a, b) { return b.length - a.length })
        for (var i = 0; i < quotes.length; i++) {
          if (s.length > quotes[i].length && s.slice(-quotes[i].length) == quotes[i]) {
            return s.slice(0, s.length - quotes[i].length)
          }
        }
        return s
      },
      // Hours between two requests, as milliseconds: whole hours from 1 to 24, 6 when the setting is missing or odd.
      refreshFor: function (hours) {
        var h = Math.round(Number(hours))
        if (!isFinite(h) || h < 1 || h > 24) h = this.defaultRefreshHours
        return h * 60 * 60 * 1000
      },
      // The API accepts 7, 30 or 90 days only: take the smallest window that covers what was asked for.
      windowFor: function (days) {
        var d = Number(days)
        for (var i = 0; i < this.allowedDays.length; i++) {
          if (d <= this.allowedDays[i]) return this.allowedDays[i]
        }
        return this.allowedDays[this.allowedDays.length - 1]
      },
      // 1735689600 (seconds) -> "2025-01-01", the UTC day AssetFeed counts in.
      dayOf: function (seconds) {
        return new Date(seconds * 1000).toISOString().slice(0, 10)
      },
      // [{date, value}] -> {"2026-12-08": 12, ...}; a day without a number stays out of the map.
      toDayMap: function (series) {
        var map = {}
        for (var i = 0; i < series.length; i++) {
          var v = series[i].value
          if (typeof v == "number" && isFinite(v)) map[series[i].date] = v
        }
        return map
      },
      // One value per bar. mentions: 0 on a day with none. mood: the last known reading is carried
      // forward over a day with too few posts, and the bars before the loaded window sit at 50 (neutral).
      valuesForBars: function (times, dayMap, kind) {
        var out = []
        var last = kind == "mood" ? 50 : 0
        for (var i = 0; i < times.length; i++) {
          var day = this.dayOf(times[i])
          if (Object.prototype.hasOwnProperty.call(dayMap, day)) {
            last = dayMap[day]
            out.push(last)
          } else if (kind == "mood") {
            out.push(last)
          } else {
            out.push(0)
          }
        }
        return out
      },
      key: function (assetClass, identifier, kind, days) {
        return assetClass + ":" + identifier.toUpperCase() + ":" + kind + ":" + days
      },
      request: function (assetClass, identifier, kind, days, apiKey) {
        var query = "class=" + encodeURIComponent(assetClass) + "&identifier=" + encodeURIComponent(identifier) +
          "&kind=" + encodeURIComponent(kind) + "&days=" + encodeURIComponent(days)
        return {
          url: this.apiBase.replace(/\/$/, "") + "/get_chart_data?" + query,
          headers: { "Authorization": "Bearer " + apiKey, "Accept": "application/json" }
        }
      },
      // Loads one series into entries[key]; entries[key].map is read by the indicator on its next tick.
      load: function (assetClass, identifier, kind, days, apiKey) {
        var self = this
        var key = this.key(assetClass, identifier, kind, days)
        var entry = this.entries[key] = this.entries[key] || { map: {}, status: "loading", message: "" }
        var req = this.request(assetClass, identifier, kind, days, apiKey)

        return fetch(req.url, { method: "GET", headers: req.headers }).then(function (res) {
          return res.json().catch(function () { return null }).then(function (body) {
            if (res.status == 401) {
              entry.status = "error"; entry.message = "AssetFeed does not accept this API key"
            } else if (res.status == 402 || res.status == 429) {
              entry.status = "error"; entry.message = "AssetFeed usage limit is reached"
            } else if (res.status == 422 || res.status == 404) {
              entry.status = "error"
              entry.message = (body && body.error && body.error.message) || "AssetFeed has no mention data for " + identifier
            } else if (!res.ok || !body || body.success === false || !body.data || !body.data.series) {
              entry.status = "error"; entry.message = "AssetFeed answered with status " + res.status
            } else {
              entry.map = self.toDayMap(body.data.series)
              entry.status = "ok"; entry.message = ""
            }
            if (entry.status == "error") console.warn("[AssetFeed] " + identifier + " " + kind + ": " + entry.message)
          })
        }).catch(function (e) {
          entry.status = "error"
          entry.message = "Could not reach AssetFeed (" + (e && e.message ? e.message : e) + ")"
          console.warn("[AssetFeed] " + entry.message)
        })
      }
    }
  }

  var af = window.assetfeedAttention
  var chartHandle = getChartHandleByContext(context)
  var apiKey = String(getIndiParameter(context, "apiKey") || "").trim()
  var assetClass = String(getIndiParameter(context, "assetClass") || "crypto").trim().toLowerCase()
  var typed = String(getIndiParameter(context, "identifier") || "").trim()
  var identifier = typed != "" ? typed : af.coinFromSymbol(getChartSymbolNameByContext(context))
  var days = af.windowFor(getIndiParameter(context, "days"))
  var refreshMs = af.refreshFor(getIndiParameter(context, "refreshHours"))

  af.charts = af.charts || {}
  af.timers = af.timers || {}
  var slot = chartHandle + "-mood"

  // Init can run again for the same chart; stop the old timer first so the requests never pile up.
  if (af.timers[slot]) {
    clearInterval(af.timers[slot])
    delete af.timers[slot]
  }

  if (apiKey == "") {
    console.warn("[AssetFeed] Enter your AssetFeed API key in the indicator settings (free key: https://assetfeed.com/api).")
    return
  }
  if (!identifier) {
    console.warn("[AssetFeed] Could not tell the asset from the chart symbol; type it in the identifier setting.")
    return
  }

  af.charts[slot] = { key: af.key(assetClass, identifier, "index", days) }
  af.load(assetClass, identifier, "index", days, apiKey)
  af.timers[slot] = setInterval(function () {
    af.load(assetClass, identifier, "index", days, apiKey)
  }, refreshMs)
},
function (context) { // Deinit()
  var af = window.assetfeedAttention
  var slot = getChartHandleByContext(context) + "-mood"
  if (af && af.timers && af.timers[slot]) {
    clearInterval(af.timers[slot])
    delete af.timers[slot]
  }
  if (af && af.charts) delete af.charts[slot]
})
