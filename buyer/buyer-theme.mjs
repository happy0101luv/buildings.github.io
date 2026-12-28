export const buyerTheme = {
  cssVar: { key: 'buyer-ant-theme' },
  token: {
    colorPrimary: '#c32b2d', colorText: '#211e1a', colorTextPlaceholder: '#777068',
    colorLink: '#c32b2d', colorLinkHover: '#a82023',
    colorBorder: '#ded9cf', colorBgContainer: '#fffefa', colorBgElevated: '#fffefa',
    fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", system-ui, sans-serif',
    fontSize: 14, borderRadius: 8, controlHeight: 40,
  },
  components: {
    Input: { activeShadow: '0 0 0 2px rgba(195, 43, 45, 0.12)' },
    Select: { optionSelectedBg: '#fae9e4', optionActiveBg: '#f5f0e9' },
    DatePicker: { cellWidth: 32, cellHeight: 30, activeShadow: '0 0 0 2px rgba(195, 43, 45, 0.12)' },
  },
};
