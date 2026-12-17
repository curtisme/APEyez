/**
 * Minimal Light DOM element builder and keyboard tab helper.
 */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  let deferredValue;
  let hasDeferredValue = false;

  if (props && typeof props === 'object') {
    for (const [key, val] of Object.entries(props)) {
      if (val === undefined || val === null || val === false) {
        continue;
      }

      if (key === 'on' && val && typeof val === 'object') {
        for (const [eventName, handler] of Object.entries(val)) {
          if (typeof handler === 'function') {
            node.addEventListener(eventName, handler);
          }
        }
      } else if (key.startsWith('on') && typeof val === 'function') {
        node.addEventListener(key.slice(2).toLowerCase(), val);
      } else if (key === 'dataset' && typeof val === 'object') {
        for (const [dKey, dVal] of Object.entries(val)) {
          if (dVal !== undefined && dVal !== null) {
            node.dataset[dKey] = String(dVal);
          }
        }
      } else if (key === 'value') {
        deferredValue = val;
        hasDeferredValue = true;
      } else if (
        key === 'className' ||
        key === 'textContent' ||
        key === 'id' ||
        key === 'type' ||
        key === 'checked' ||
        key === 'disabled' ||
        key === 'hidden' ||
        key === 'placeholder' ||
        key === 'readOnly' ||
        key === 'tabIndex' ||
        key === 'title' ||
        key === 'htmlFor' ||
        key === 'rows'
      ) {
        node[key] = val;
      } else if (val === true) {
        node.setAttribute(key, '');
      } else {
        node.setAttribute(key, String(val));
      }
    }
  }

  for (const child of children.flat(Infinity)) {
    if (child === undefined || child === null || child === false) {
      continue;
    }
    if (typeof child === 'string' || typeof child === 'number') {
      node.appendChild(document.createTextNode(String(child)));
    } else {
      node.appendChild(child);
    }
  }

  if (hasDeferredValue) {
    node.value = deferredValue;
  }

  return node;
}

/**
 * Arrow/Home/End keyboard navigation across [role="tab"] buttons.
 */
export function handleTabBarKeydown(event, tabOrder, onSelect) {
  const target = event.target?.closest?.('[role="tab"]');
  if (!target) {
    return;
  }

  const currentId = target.dataset?.tab;
  const idx = tabOrder.indexOf(currentId);
  if (idx === -1) {
    return;
  }

  let nextIdx = -1;
  if (event.key === 'ArrowRight') {
    nextIdx = (idx + 1) % tabOrder.length;
  } else if (event.key === 'ArrowLeft') {
    nextIdx = (idx - 1 + tabOrder.length) % tabOrder.length;
  } else if (event.key === 'Home') {
    nextIdx = 0;
  } else if (event.key === 'End') {
    nextIdx = tabOrder.length - 1;
  }

  if (nextIdx === -1) {
    return;
  }

  event.preventDefault();
  const nextId = tabOrder[nextIdx];
  onSelect(nextId);
  const root = target.parentElement;
  const nextBtn = root?.querySelector?.(`[role="tab"][data-tab="${nextId}"]`);
  nextBtn?.focus?.();
}

export function cloneValue(value) {
  return typeof structuredClone === 'function'
    ? structuredClone(value)
    : JSON.parse(JSON.stringify(value));
}
