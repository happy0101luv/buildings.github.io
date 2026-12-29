const labels = /(收货人|收件人|联系人|姓名|手机号码|手机号|手机|联系电话|电话|所在地区|省市区|收货地址|详细地址|地址)\s*[:：]\s*/g;
const kinds = {
  收货人: 'recipient', 收件人: 'recipient', 联系人: 'recipient', 姓名: 'recipient',
  手机号码: 'phone', 手机号: 'phone', 手机: 'phone', 联系电话: 'phone', 电话: 'phone',
  所在地区: 'address', 省市区: 'address', 收货地址: 'address', 详细地址: 'address', 地址: 'address',
};
const phonePattern = /(?<![\d*])(?:(?:\+86|0086)[ \t-]*)?(1[3-9][ \t-]*\d(?:[ \t-]*\d){8})(?![\d*])/g;
const addressPattern = /[\p{Script=Han}]{2,}(?:省|市|区|县|镇|乡|村|街道|路|巷|社区|小区|花园|华庭|大厦|公寓)|(?:[a-z]\s*)?\d+\s*(?:号|栋|幢|楼|单元|室|座)/iu;
const namePattern = /^(?:[\p{Script=Han}·]{1,10}|[a-z][a-z .'-]{1,29})$/iu;
const trim = (value) => value.replace(/^[\s,，、:：;；]+|[\s,，、:：;；]+$/g, '');

export function parseShippingDetails(raw) {
  const text = raw.replace(/\r\n?/g, '\n').replace(/[０-９]/g, (digit) => String.fromCharCode(digit.charCodeAt(0) - 65248))
    .replace(/＋/g, '+').replace(/\\+/g, '\n');
  const phones = new Set(Array.from(text.matchAll(phonePattern), ([, phone]) => phone.replace(/\D/g, '')));
  const pieces = text.replace(labels, (_, label) => `\n${kinds[label]}\u0001`).split(/[\n;；]+/);
  const names = [];
  const exactNames = [];
  const address = [];
  const units = [];

  for (const piece of pieces) {
    const [first, labelled] = piece.split('\u0001');
    const kind = labelled === undefined ? '' : first;
    const source = labelled ?? first;
    const nearPhone = Array.from(source.matchAll(phonePattern)).length > 0;
    for (const value of source.replace(phonePattern, '\n').split(/\n+/).map(trim).filter(Boolean)) {
      if (kind === 'address' || addressPattern.test(value)) {
        const trailingName = kind ? null : /^(.*(?:\d|栋|幢|座|楼|层|室|单元|号))[ \t,，]+([\p{Script=Han}·]{1,6})$/u.exec(value);
        if (trailingName && nearPhone && addressPattern.test(trailingName[1]) && !addressPattern.test(trailingName[2])) {
          address.push(trim(trailingName[1]));
          names.push({ value: trailingName[2], nearPhone });
        } else address.push(value);
      }
      else if (kind === 'recipient' && namePattern.test(value)) exactNames.push(value);
      else if (kind !== 'phone' && namePattern.test(value)) names.push({ value, nearPhone });
      else if (kind !== 'phone' && /^[a-z]?\d{1,6}(?:[-–]\d{1,5})?$/i.test(value)) units.push(value);
    }
  }

  const candidateNames = exactNames.length ? exactNames : names.some((entry) => entry.nearPhone)
    ? names.filter((entry) => entry.nearPhone).map(({ value }) => value) : address.length ? names.map(({ value }) => value) : [];
  const uniqueNames = [...new Set(candidateNames)];
  return {
    recipient: uniqueNames.length === 1 ? uniqueNames[0] : '',
    phone: phones.size === 1 ? [...phones][0] : '',
    address: address.length ? [...address, ...units].join(' ') : '',
  };
}
