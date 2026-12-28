import { useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { StyleProvider } from '@ant-design/cssinjs';
import ConfigProvider from 'antd/es/config-provider';
import DatePicker from 'antd/es/date-picker';
import Input from 'antd/es/input';
import Modal from 'antd/es/modal/Modal';
import Select from 'antd/es/select';
import zhCN from 'antd/locale/zh_CN';
import dayjs from 'dayjs';
import 'dayjs/locale/zh-cn';
import { buyerTheme } from './buyer-theme.mjs';

dayjs.locale('zh-cn');

const bindings = new Map();
const theme = { ...buyerTheme, zeroRuntime: true };
let activePopup;
let showDiscardConfirmation;

function snapshot(control) {
  const filterSelect = control.id === 'channelFilter' || control.name === 'type';
  const options = control instanceof HTMLSelectElement ? Array.from(control.options)
    .filter((option) => (option.value || filterSelect) && !option.hidden)
    .map(({ value, label, disabled }) => ({ value, label, disabled })) : undefined;
  return { value: control.value, disabled: control.disabled, invalid: control.getAttribute('aria-invalid') === 'true', options };
}

function sync(binding) {
  const next = snapshot(binding.control);
  const key = JSON.stringify(next);
  if (key === binding.key) return;
  binding.key = key;
  binding.state = next;
  binding.subscribers.forEach((listener) => listener());
}

export function syncBuyerControls(scope = document) {
  for (const binding of bindings.values()) {
    if (scope === binding.control || scope.contains(binding.control)) sync(binding);
  }
}

export function focusBuyerControl(control) {
  if (!control) return;
  const host = bindings.get(control)?.host;
  (host?.querySelector('input, textarea, [tabindex="0"]') ?? control).focus({ preventScroll: true });
  (host ?? control).scrollIntoView({ block: 'nearest' });
}

export function confirmDiscardEdits(container) {
  if (!showDiscardConfirmation) return Promise.resolve(false);
  activePopup?.close();
  return new Promise((resolve) => showDiscardConfirmation({ container, resolve, open: true }));
}

function DiscardConfirmation() {
  const [request, setRequest] = useState(null);
  useLayoutEffect(() => {
    showDiscardConfirmation = setRequest;
    return () => { showDiscardConfirmation = undefined; };
  }, []);
  if (!request) return null;
  const finish = (confirmed) => setRequest((current) => current?.open ? { ...current, confirmed, open: false } : current);
  return <Modal title="退出编辑？" open={request.open} getContainer={() => request.container} centered width={416}
    closable={false} mask={{ closable: false }} okText="放弃修改" cancelText="继续编辑"
    okButtonProps={{ danger: true }} cancelButtonProps={{ autoFocus: true }}
    onOk={() => finish(true)} onCancel={(event) => { event?.preventDefault(); finish(false); }}
    afterClose={() => { setRequest(null); request.resolve(request.confirmed === true); }}>
    本次修改还没保存，退出后将丢失这些修改。
  </Modal>;
}

function writeValue(binding, value) {
  const { control } = binding;
  if (value === control.value) return;
  control.value = value;
  sync(binding);
  control.dispatchEvent(new Event('input', { bubbles: true }));
  if (control instanceof HTMLSelectElement || control.type === 'date') control.dispatchEvent(new Event('change', { bubbles: true }));
}

function popupContainer(node) {
  return node.closest('dialog') ?? document.body;
}

function popupPlacement(node) {
  const box = node.getBoundingClientRect();
  const dialog = node.closest('dialog')?.getBoundingClientRect();
  const right = Math.min(innerWidth, dialog?.right ?? innerWidth);
  const panelWidth = 290;
  return right - box.left < panelWidth && box.right - (dialog?.left ?? 0) >= panelWidth ? 'bottomRight' : 'bottomLeft';
}

function BuyerControl({ binding }) {
  const { control, host, id, label } = binding;
  const state = useSyncExternalStore(binding.subscribe, binding.getSnapshot);
  const [placement, setPlacement] = useState('bottomLeft');
  const [open, setOpen] = useState(false);
  const status = state.invalid ? 'error' : undefined;
  const common = { id, 'aria-label': label, 'aria-invalid': state.invalid || undefined, disabled: state.disabled, status };
  const openPopup = (nextOpen) => {
    if (nextOpen) {
      if (activePopup && activePopup.host !== host) activePopup.close();
      setPlacement(popupPlacement(host));
      activePopup = { host, close: () => openPopup(false) };
    } else if (activePopup?.host === host) {
      activePopup = undefined;
    }
    setOpen(nextOpen);
  };

  if (control instanceof HTMLSelectElement) {
    return <Select {...common} value={state.value || undefined} options={state.options}
      placeholder={control.options[0]?.label} getPopupContainer={popupContainer} open={open} onOpenChange={openPopup}
      allowClear={control.options[0]?.value === ''} placement={placement}
      onChange={(value) => writeValue(binding, value ?? '')} />;
  }
  if (control.type === 'date') {
    return <DatePicker {...common} format="YYYY/MM/DD" placeholder="选择日期" allowClear
      getPopupContainer={popupContainer} open={open} onOpenChange={openPopup} placement={placement}
      inputReadOnly={matchMedia('(pointer: coarse)').matches}
      value={state.value ? dayjs(state.value) : null} onChange={(value) => writeValue(binding, value?.format('YYYY-MM-DD') ?? '')} />;
  }

  const textProps = {
    ...common, value: state.value, autoComplete: 'off', placeholder: control.placeholder,
    maxLength: control.maxLength >= 0 ? control.maxLength : undefined,
    onChange: (event) => writeValue(binding, event.target.value),
  };
  if (control instanceof HTMLTextAreaElement) return <Input.TextArea {...textProps} rows={control.rows} />;
  return <Input {...textProps} type={control.type === 'tel' ? 'tel' : 'text'}
    inputMode={control.type === 'search' ? 'search' : control.inputMode || undefined} allowClear={control.type === 'search'} />;
}

export function mountBuyerControls() {
  const selector = '#editorForm .field > :is(input, select, textarea), #operationFilters .field > :is(input, select), #search, #channelFilter, #operationSearch';
  document.querySelectorAll(selector).forEach((control, index) => {
    const host = document.createElement('span');
    host.className = 'buyer-control';
    const labelElement = control.parentElement;
    const id = `buyer-ui-${index + 1}`;
    const label = control.getAttribute('aria-label') || Array.from(labelElement.childNodes)
      .filter((node) => node.nodeType === Node.TEXT_NODE || node.classList?.contains('visually-hidden'))
      .map((node) => node.textContent.trim()).filter(Boolean).join(' ');
    control.hidden = true;
    control.classList.add('buyer-value');
    control.after(host);
    if (labelElement instanceof HTMLLabelElement) labelElement.htmlFor = id;
    const subscribers = new Set();
    const state = snapshot(control);
    const binding = {
      control, host, id, label, subscribers, state, key: JSON.stringify(state),
      subscribe: (listener) => { subscribers.add(listener); return () => subscribers.delete(listener); },
      getSnapshot: () => binding.state,
    };
    bindings.set(control, binding);
  });
  const root = document.createElement('div');
  document.body.append(root);
  // Intercept native dialog cancellation while an Ant popup is still open.
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !activePopup) return;
    event.preventDefault();
    event.stopPropagation();
    activePopup.close();
  }, true);
  document.addEventListener('close', (event) => {
    if (activePopup?.host.closest('dialog') === event.target) activePopup.close();
  }, true);
  // All visible component rules come from the extracted stylesheet. Keep Ant's token cache off the page.
  const tokenCache = document.createElement('div').attachShadow({ mode: 'closed' });
  flushSync(() => createRoot(root).render(<StyleProvider container={tokenCache}>
    <ConfigProvider locale={zhCN} theme={theme}>
      {[...bindings.values()].map((binding) => createPortal(<BuyerControl binding={binding} />, binding.host, binding.id))}
      <DiscardConfirmation />
    </ConfigProvider>
  </StyleProvider>));
}
