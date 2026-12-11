/* 风格预设：滤镜 + 色调 + 颗粒 + 暗角 */
(function () {
  var PLL = (window.PLL = window.PLL || {});

  PLL.STYLES = {
    clean: {
      id: "clean",
      name: "原图纯净",
      filter: "none",
      tint: null,
      grain: 0.1,
      vignette: 0.12,
      border: "#FFFFFF",
      bg: "#111111"
    },
    hk: {
      id: "hk",
      name: "港风胶片",
      filter: "saturate(1.14) contrast(1.07) sepia(0.16) brightness(0.97)",
      tint: { color: "255,150,60", alpha: 0.08, blend: "overlay" },
      grain: 0.38,
      vignette: 0.4,
      border: "#FFFFFF",
      bg: "#0E0B09"
    },
    polaroid: {
      id: "polaroid",
      name: "复古拍立得",
      filter: "brightness(1.07) contrast(0.9) saturate(1.02) sepia(0.1)",
      tint: { color: "255,220,170", alpha: 0.1, blend: "overlay" },
      grain: 0.24,
      vignette: 0.26,
      border: "#FFF8EC",
      bg: "#E9DCC6"
    },
    cinema: {
      id: "cinema",
      name: "极简电影感",
      filter: "contrast(1.1) saturate(0.86) brightness(0.96)",
      tint: { color: "40,90,120", alpha: 0.1, blend: "soft-light" },
      grain: 0.16,
      vignette: 0.46,
      border: "#FFFFFF",
      bg: "#0B0D0F"
    },
    y2k: {
      id: "y2k",
      name: "Y2K 千禧",
      filter: "saturate(1.3) contrast(1.12) hue-rotate(-8deg) brightness(1.02)",
      tint: { color: "150,110,255", alpha: 0.1, blend: "soft-light" },
      grain: 0.2,
      vignette: 0.2,
      border: "#F2ECFF",
      bg: "#141024"
    }
  };

  PLL.STYLE_ORDER = ["clean", "hk", "polaroid", "cinema", "y2k"];
})();