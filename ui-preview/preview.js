const root = document.getElementById('app');
const query = new URLSearchParams(location.search);
const allowedScreens = new Set(['home', 'voice', 'orders', 'calls', 'retailers', 'bills', 'settings']);
const state = {
  role: query.get('role') === 'retailer' ? 'retailer' : 'supplier',
  screen: allowedScreens.has(query.get('view')) ? query.get('view') : 'home',
  recording: false,
  paused: false,
  compared: false,
  retailerSearch: '',
  selectedRetailer: 'SS Retailer',
  items: [
    { name: 'Maida', unit: 'kg', qty: 5, rate: 100 },
    { name: 'Mustard oil', unit: 'L', qty: 2, rate: 150 },
    { name: 'Chilli powder', unit: 'kg', qty: 1, rate: 280 }
  ],
  discount: 5,
  gst: 5,
  orderFilter: 'All',
  selectedOrder: 'BV-1042',
  selectedBill: 'INV-042',
  muted: false,
  speaker: false,
  captions: true,
  callEnded: false,
  toast: ''
};
const demoRetailers = [
  { name: 'SS Retailer', initials: 'SS', detail: 'Connected · 98765 43210 · Jaipur' },
  { name: 'Djd Traders', initials: 'DJ', detail: 'Connected · 98111 22334 · Jaipur' },
  { name: 'RK Traders', initials: 'RK', detail: 'Connected · 98888 55443 · Ajmer' }
];
const demoOrders = [
  { id: 'BV-1042', name: 'SS Retailer', date: 'Today, 10:42 AM', total: 1077.30, status: 'Confirmed', initials: 'SS' },
  { id: 'BV-1041', name: 'Djd Traders', date: 'Today, 9:18 AM', total: 6240, status: 'Draft', initials: 'DJ' },
  { id: 'BV-1040', name: 'RK Traders', date: 'Yesterday, 4:05 PM', total: 3150, status: 'Invoiced', initials: 'RK' },
  { id: 'BV-1039', name: 'SS Retailer', date: 'Yesterday, 11:24 AM', total: 2280, status: 'Confirmed', initials: 'SS' }
];
const demoBills = [
  { id: 'INV-042', type: 'Tax invoice', sender: 'BULLA BROTHERS', date: 'Today, 10:52 AM', total: 1077.30, new: true },
  { id: 'OC-108', type: 'Order confirmation', sender: 'BULLA BROTHERS', date: 'Yesterday, 4:20 PM', total: 3150 },
  { id: 'INV-041', type: 'Tax invoice', sender: 'Sharma Wholesale', date: '5 Nov, 1:30 PM', total: 6240 }
];
const money = value => '₹' + Number(value).toLocaleString('en-IN', { minimumFractionDigits: value % 1 ? 2 : 0, maximumFractionDigits: 2 });
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const ic = (name, size = '') => `<svg class="icon ${size}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
const button = (label, action, iconName = '', variant = '', extra = '') => `<button class="btn ${variant}" data-action="${action}" ${extra}>${iconName ? ic(iconName) : ''}${label}</button>`;
const tag = (label, tone = '') => `<span class="tag ${tone}"><i class="pill-dot"></i>${label}</span>`;
const pageHead = (kicker, title, sub, actions = '') => `<div class="page-head"><div><p class="eyebrow">${kicker}</p><h1 class="page-title">${title}</h1><p class="page-sub">${sub}</p></div><div class="page-actions">${actions}</div></div>`;
const card = (content, cls = '') => `<section class="card ${cls}">${content}</section>`;

function navItems() {
  return state.role === 'supplier'
    ? [['home', 'Overview', 'home'], ['voice', 'Voice to order', 'mic'], ['orders', 'Orders & bills', 'orders'], ['calls', 'Calls', 'call'], ['retailers', 'Retailers', 'users'], ['settings', 'Settings', 'settings']]
    : [['home', 'Overview', 'home'], ['bills', 'My bills', 'receipt'], ['calls', 'Supplier calls', 'call'], ['settings', 'Settings', 'settings']];
}
function navButton([id, label, iconName], mobile = false) {
  return mobile
    ? `<button data-screen="${id}" class="${state.screen === id ? 'active' : ''}" aria-label="${label}"><span class="nav-icon">${ic(iconName)}</span>${label}</button>`
    : `<button data-screen="${id}" class="nav-btn ${state.screen === id ? 'active' : ''}" ${state.screen === id ? 'aria-current="page"' : ''}>${ic(iconName)}<span>${label}</span></button>`;
}
function shell(content) {
  const items = navItems();
  const heading = items.find(item => item[0] === state.screen)?.[1] ?? 'Overview';
  return `<div class="preview-bar"><div class="preview-left"><i class="preview-dot"></i><span>Design preview · sample data · no live actions</span></div><div class="preview-right"><span>See both experiences</span><div class="preview-switch"><button data-role="supplier" class="${state.role === 'supplier' ? 'active' : ''}">Supplier</button><button data-role="retailer" class="${state.role === 'retailer' ? 'active' : ''}">Retailer</button></div></div></div>
  <div class="app-shell"><aside class="sidebar"><div class="brand"><div class="brand-mark">बो</div><div><div class="brand-name">BoloVyapar</div><div class="brand-sub">BUSINESS, SPOKEN</div></div></div>
    <p class="sidebar-kicker">WORKSPACE</p><nav class="nav-list" aria-label="Main navigation">${items.filter(item => item[0] !== 'settings').map(item => navButton(item)).join('')}</nav>
    <div class="nav-spacer"></div><p class="sidebar-kicker">ACCOUNT</p><nav class="nav-list">${navButton(items.at(-1))}</nav>
    <div class="sidebar-bottom"><div class="support-card"><span class="tiny">NEED A HAND?</span><strong>Run your business with less paperwork.</strong><button data-action="help">See what’s new ${ic('arrow', 'sm')}</button></div><div class="profile-mini"><div class="avatar sidebar-avatar">${state.role === 'supplier' ? 'BB' : 'SS'}</div><div><b>${state.role === 'supplier' ? 'BULLA BROTHERS' : 'SS Retailer'}</b><span>${state.role === 'supplier' ? 'Supplier account' : 'Retailer account'}</span></div></div></div>
  </aside><main class="main-pane"><header class="workspace-header"><div class="mobile-brand"><div class="brand-mark">बो</div><b>BoloVyapar</b></div><div class="breadcrumb">Workspace <span> / </span><b>${heading}</b></div><div class="header-actions"><button class="circle-button" data-action="notifications" aria-label="Notifications">${ic('bell', 'sm')}<i class="ping"></i></button><button class="header-business" data-action="switch-role">${state.role === 'supplier' ? 'BULLA BROTHERS' : 'SS Retailer'} ${ic('more', 'sm')}</button></div></header><div class="page">${content}</div></main></div>
  <nav class="bottom-nav" aria-label="Mobile navigation">${items.slice(0, 5).map(item => navButton(item, true)).join('')}</nav>${state.toast ? `<div class="toast" role="status">${ic('check', 'sm')}${esc(state.toast)}</div>` : ''}`;
}

function metric(label, value, iconName, foot = '', tone = '') {
  return card(`<div class="metric-icon ${tone}">${ic(iconName)}</div><span class="metric-label">${label}</span><span class="metric-value">${value}</span><div class="metric-foot">${foot}</div>`, 'metric');
}
function recentRow(order) {
  const tone = order.status === 'Confirmed' ? 'green' : order.status === 'Draft' ? 'amber' : 'blue';
  return `<div class="list-row"><div class="row-main"><div class="row-avatar ${order.status === 'Draft' ? 'amber' : ''}">${order.initials}</div><div><div class="row-title">${order.name}</div><div class="row-sub">${order.id} · ${order.date}</div></div></div><div class="row-end"><div class="row-price">${money(order.total)}</div>${tag(order.status, tone)}</div></div>`;
}
function supplierHome() {
  return `${pageHead('Saturday, 7 November 2026', 'Good morning, Bulla Brothers', 'Everything you need to run today’s orders, calls and collections.', button('New voice order', 'goto-voice', 'mic'))}
  <section class="hero"><div class="hero-copy"><p class="eyebrow">FASTER ORDER TAKING</p><h2>From a conversation<br>to a ready-to-check bill.</h2><p>Record a voice order, review every item, then confirm and share it with a connected retailer.</p>${button('Start voice order', 'goto-voice', 'mic')}</div><div class="hero-art" aria-hidden="true"><div class="paper"><div class="line mid"></div><div class="line"></div><div class="line short"></div><div class="line mid"></div><div class="total"></div></div><div class="mic-bubble">${ic('mic', 'xl')}</div></div></section>
  <div class="metric-grid">${metric('Orders today', '18', 'orders', '+4 from yesterday')}${metric('Sales today', '₹1,42,500', 'receipt', 'Across confirmed orders')}${metric('Awaiting review', '03', 'clock', 'Two voice drafts need you', 'amber')}${metric('Outstanding', '₹34,750', 'users', 'From 6 retailers')}</div>
  <div class="two-col">${card(`<div class="section-head"><div><h2 class="card-title">Recent orders</h2><p class="card-sub">Latest activity from your business</p></div><button class="text-link" data-screen="orders">View all ${ic('arrow', 'sm')}</button></div>${demoOrders.slice(0, 3).map(recentRow).join('')}`, 'card-pad')}
  ${card(`<div class="section-head"><div><h2 class="card-title">Quick actions</h2><p class="card-sub">The most-used work, one tap away</p></div></div><div class="action-grid"><button class="action-tile" data-screen="voice"><span class="action-icon">${ic('mic')}</span><span><b>Voice order</b><small>Speak and review</small></span></button><button class="action-tile" data-screen="calls"><span class="action-icon amber">${ic('call')}</span><span><b>Call retailer</b><small>Talk and capture</small></span></button><button class="action-tile" data-screen="orders"><span class="action-icon">${ic('receipt')}</span><span><b>Orders & bills</b><small>Confirm and send</small></span></button><button class="action-tile" data-screen="retailers"><span class="action-icon amber">${ic('users')}</span><span><b>Retailers</b><small>Manage connections</small></span></button></div><div class="subtle-note">${ic('shield')} Prices, tax and bill totals remain reviewable before anything is confirmed.</div>`, 'card-pad')}</div>
  <div class="two-col" style="margin-top:17px">${card(`<div class="section-head"><div><h2 class="card-title">Connected retailers</h2><p class="card-sub">Ready for orders and bill delivery</p></div><button class="text-link" data-screen="retailers">See network ${ic('arrow', 'sm')}</button></div>${demoRetailers.map(r => `<div class="network-row"><div class="avatar">${r.initials}</div><div><b>${r.name}</b><small>${r.detail.split(' · ').at(-1)}</small></div>${tag('Connected', 'green')}</div>`).join('')}`, 'card-pad')}${card(`<div class="section-head"><div><h2 class="card-title">Your next step</h2><p class="card-sub">Keep orders moving smoothly</p></div>${ic('spark', 'lg')}</div><p class="tiny muted" style="line-height:1.7">Two drafts have prices or units to review. Finish them before sending the confirmation PDF.</p>${button('Review order drafts', 'goto-orders', 'arrow', 'secondary')}`, 'card-pad')}</div>`;
}
function retailerHome() {
  return `${pageHead('RETAILER WORKSPACE', 'Hello, SS Retailer', 'Keep track of bills, payments and calls from your suppliers.', button('View received bills', 'goto-bills', 'receipt'))}
  <section class="hero"><div class="hero-copy"><p class="eyebrow">YOUR BUSINESS, ORGANIZED</p><h2>Every supplier bill<br>in one clear place.</h2><p>New confirmations and tax invoices are easy to find, download and share.</p>${button('Open my bills', 'goto-bills', 'receipt')}</div><div class="hero-art" aria-hidden="true"><div class="paper"><div class="line mid"></div><div class="line"></div><div class="line short"></div><div class="total"></div></div><div class="mic-bubble">${ic('receipt', 'xl')}</div></div></section>
  <div class="metric-grid">${metric('Bills received', '12', 'receipt', '1 new today')}${metric('Total due', '₹8,420', 'clock', 'Across 3 suppliers', 'amber')}${metric('Orders', '27', 'orders', 'In your history')}${metric('Suppliers', '03', 'users', 'Connected businesses')}</div>
  <div class="two-col">${card(`<div class="section-head"><div><h2 class="card-title">Recent bills</h2><p class="card-sub">New documents from your suppliers</p></div><button class="text-link" data-screen="bills">View all ${ic('arrow', 'sm')}</button></div>${demoBills.map(b => `<div class="list-row"><div class="row-main"><div class="row-avatar">${ic('receipt', 'sm')}</div><div><div class="row-title">${b.type} ${b.id}</div><div class="row-sub">${b.sender} · ${b.date}</div></div></div><div class="row-end"><div class="row-price">${money(b.total)}</div>${b.new ? tag('New', 'green') : ''}</div></div>`).join('')}`, 'card-pad')}
  ${card(`<h2 class="card-title">Stay on top of your business</h2><p class="card-sub" style="margin-bottom:16px">A simple way to find what matters</p><div class="action-grid"><button class="action-tile" data-screen="bills"><span class="action-icon">${ic('receipt')}</span><span><b>My bills</b><small>Download PDFs</small></span></button><button class="action-tile" data-screen="calls"><span class="action-icon amber">${ic('call')}</span><span><b>Supplier calls</b><small>Take a call</small></span></button></div><div class="subtle-note">${ic('bell')} New bills sent in app can notify your phone and open directly to the bill.</div>`, 'card-pad')}</div>`;
}

function step(label, number, mode = '') { return `<div class="step ${mode}"><span class="step-num">${mode === 'done' ? ic('check', 'sm') : number}</span>${label}</div>`; }
function field(label, value, key, itemIndex, extra = '') { return `<label class="${extra}"><span class="field-label">${label}</span><input class="field-input" data-item="${itemIndex}" data-key="${key}" value="${esc(value)}" ${key === 'name' ? 'type="text"' : 'type="number" min="0" step="0.01"'}></label>`; }
function voiceItem(item, index) {
  return `<div class="item-panel"><div class="item-head"><div><b>Item ${index + 1} · ${esc(item.name)}</b><br><small>Heard in the recording · check before confirming</small></div>${tag('Checked', 'green')}</div><div class="item-grid">${field('Product', item.name, 'name', index, 'product-field')}${field(`Quantity (${item.unit})`, item.qty, 'qty', index)}${field(`Rate (₹ / ${item.unit})`, item.rate, 'rate', index)}<label><span class="field-label">Unit</span><input class="field-input" value="${item.unit}" disabled></label></div><div class="item-total"><span>${item.qty} ${item.unit} × ${money(item.rate)}</span><strong data-item-total="${index}">${money(item.qty * item.rate)}</strong></div></div>`;
}
function voiceTotals() {
  const subtotal = state.items.reduce((sum, item) => sum + Number(item.qty || 0) * Number(item.rate || 0), 0);
  const discount = subtotal * Number(state.discount || 0) / 100;
  const tax = (subtotal - discount) * Number(state.gst || 0) / 100;
  return { subtotal, discount, tax, total: subtotal - discount + tax };
}
function voicePage() {
  const t = voiceTotals();
  const matched = demoRetailers.filter(r => r.name.toLowerCase().includes(state.retailerSearch.toLowerCase()));
  const waves = Array.from({ length: 33 }, (_, i) => `<i style="--h:${7 + ((i * 17 + 13) % 23)}px;--d:${(i % 5) * -.1}s"></i>`).join('');
  return `${pageHead('VOICE WORKFLOW', 'Voice to order', 'Capture a conversation, check the details, then create a bill.', button('See orders', 'goto-orders', 'orders', 'secondary'))}
  <div class="steps">${step('Capture', 1, 'done')}<i class="step-line"></i>${step('Review', 2, 'active')}<i class="step-line"></i>${step('Confirm', 3)}</div>
  <div class="voice-grid"><div class="voice-main">
    ${card(`<div class="record-top"><div><h2 class="card-title">Audio recording</h2><p class="card-sub">Speak normally in Hindi, English or Hinglish.</p></div><span class="record-status"><i class="pulse"></i>${state.recording ? state.paused ? 'PAUSED' : 'RECORDING' : 'READY TO RECORD'}</span></div><div class="record-area"><button class="record-button ${state.recording ? 'is-recording' : ''}" data-action="record" aria-label="${state.recording ? state.paused ? 'Resume recording' : 'Pause recording' : 'Start recording'}">${ic(state.recording ? state.paused ? 'play' : 'pause' : 'mic', 'lg')}</button><div class="record-copy"><b>${state.recording ? state.paused ? 'Recording paused' : 'Listening to your order' : 'Tap to record an order'}</b><small>${state.recording ? 'Pause and continue as needed.' : 'Up to 2 minutes · review before saving'}</small></div><div class="record-timer">${state.recording ? '00:18' : '00:00'}</div></div><div class="waveform ${state.paused ? 'paused' : ''}">${waves}</div><div class="record-footer"><span>Whisper first · backup only when needed</span>${button('Upload audio', 'upload', 'plus', 'secondary')}</div>`, 'record-card')}
    ${card(`<div class="section-head"><div><h2 class="card-title">What we heard</h2><p class="card-sub">Read this against what was actually said</p></div>${tag('Hindi + English', 'green')}</div><div class="transcript-box">“पाँच किलो <span class="transcript-highlight">मैदा</span> सौ रुपये किलो, दो लीटर सरसों तेल डेढ़ सौ रुपये लीटर, एक किलो लाल मिर्च दो सौ अस्सी रुपये किलो।”</div><div class="accuracy-row"><span>Primary transcription: Whisper</span><span><strong>3 items found</strong> · editable below</span></div>`, 'transcript')}
    ${card(`<div class="review-head"><div><h2 class="card-title">Review this order</h2><p class="card-sub">Select the retailer and check each line</p></div>${tag('3 items', 'green')}</div><div style="margin-top:17px"><span class="field-label">SEND TO RETAILER</span><div class="search-field">${ic('search', 'sm')}<input id="retailer-search" placeholder="Search connected retailers" value="${esc(state.retailerSearch)}" autocomplete="off"></div><div id="retailer-results" class="retailer-results">${state.retailerSearch ? matched.map(r => `<button class="retailer-result" data-retailer="${esc(r.name)}">${esc(r.name)} · ${r.detail}</button>`).join('') : ''}</div><div class="retailer-choice"><div class="avatar">${state.selectedRetailer.split(' ').map(x => x[0]).join('').slice(0, 2)}</div><div><strong>${esc(state.selectedRetailer)}</strong><small>Connected retailer · bills can be sent in app</small></div>${ic('check', 'sm')}</div></div><div class="divider"></div>${state.items.map(voiceItem).join('')}<div class="review-tip">${ic('spark')} If an item is missing from inventory, keep it as a one-off item and verify its name, unit, price and tax before confirming.</div>`, 'order-review')}
  </div><aside class="voice-aside">${card(`<div class="section-head"><div><h2 class="card-title">Bill summary</h2><p class="card-sub">Live totals for this draft</p></div>${ic('receipt')}</div><div class="summary-line"><span>Items subtotal</span><strong id="subtotal">${money(t.subtotal)}</strong></div><div class="summary-line"><span>Discount <input class="field-input" id="discount" type="number" min="0" max="100" value="${state.discount}" style="width:49px;min-height:28px;margin-left:5px;text-align:center"> %</span><strong id="discount-value">−${money(t.discount)}</strong></div><div class="summary-line"><span>GST <input class="field-input" id="gst" type="number" min="0" max="100" value="${state.gst}" style="width:49px;min-height:28px;margin-left:5px;text-align:center"> %</span><strong id="tax-value">+${money(t.tax)}</strong></div><hr class="summary-dash"><div class="summary-line total"><span>Order total</span><strong id="grand-total">${money(t.total)}</strong></div><div class="summary-flag">${ic('check', 'sm')} Prices and tax shown before confirmation</div><p class="summary-note">Confirming creates an order confirmation. A tax invoice is issued separately when you choose.</p>${button('Confirm order', 'confirm-order', 'check', 'wide')}${button('Save as draft', 'save-draft', 'orders', 'secondary wide')}<div class="consent-line"><span class="consent-check">${ic('check', 'sm')}</span><span>Demo only. This preview will not save an order or send a bill.</span></div>`, 'summary-card')}</aside></div>`;
}

function orderDocument() {
  const order = demoOrders.find(o => o.id === state.selectedOrder) ?? demoOrders[0];
  return card(`<div class="doc-head"><div class="doc-mark">${ic('receipt')}</div>${tag(order.status, order.status === 'Draft' ? 'amber' : order.status === 'Invoiced' ? 'blue' : 'green')}</div><div class="invoice-number">${order.id}</div><div class="doc-client">${order.name} · ${order.date}</div><table class="doc-mini-table"><thead><tr><th>Item</th><th>Qty</th><th>Amount</th></tr></thead><tbody><tr><td>Maida</td><td>5 kg</td><td>₹500</td></tr><tr><td>Mustard oil</td><td>2 L</td><td>₹300</td></tr><tr><td>Chilli powder</td><td>1 kg</td><td>₹280</td></tr></tbody></table><div class="summary-line"><span>Discount and tax</span><strong>Included</strong></div><div class="doc-total"><span>Total payable</span><strong>${money(order.total)}</strong></div><div class="doc-actions">${button('Download PDF', 'download', 'download', 'secondary')}${button('Share bill', 'share', 'send')}</div><p class="summary-note">This is a sample order preview. No PDF will be created.</p>`, 'order-document');
}
function ordersPage() {
  const visible = demoOrders.filter(o => state.orderFilter === 'All' || o.status === state.orderFilter);
  return `${pageHead('ORDERS & BILLING', 'Orders made simple', 'Review drafts, confirm orders and send bills from one place.', button('New voice order', 'goto-voice', 'mic'))}
  <div class="toolbar"><div class="search-field">${ic('search', 'sm')}<input placeholder="Search orders or retailers" id="order-search"></div><div class="segmented">${['All', 'Draft', 'Confirmed', 'Invoiced'].map(f => `<button data-filter="${f}" class="${state.orderFilter === f ? 'active' : ''}">${f}</button>`).join('')}</div></div><div class="orders-layout">${card(`<div class="order-list" id="order-list">${visible.map(o => `<button class="order-list-row ${state.selectedOrder === o.id ? 'active' : ''}" data-order="${o.id}"><div class="row-avatar">${o.initials}</div><div><div class="row-title">${o.name}</div><div class="row-sub">${o.id} · ${o.date}</div></div><div class="row-end"><div class="row-price">${money(o.total)}</div>${tag(o.status, o.status === 'Draft' ? 'amber' : o.status === 'Invoiced' ? 'blue' : 'green')}</div></button>`).join('')}</div>`)}${orderDocument()}</div>`;
}

function callsPage() {
  return `${pageHead('VOICE CALLS', 'A call that feels familiar', 'Talk clearly, control your audio, and follow the conversation.', button('Recent calls', 'recent-calls', 'clock', 'secondary'))}
  <div class="call-layout"><section class="call-surface"><div class="call-top"><span>BOLOVYAPAR AUDIO</span><span class="badge"><i class="pill-dot" style="color:#9de2ad"></i>${state.callEnded ? 'CALL ENDED' : 'ENCRYPTED CALL'}</span></div><div class="call-identity"><div class="call-avatar">${state.role === 'supplier' ? 'DJ' : 'BB'}</div><h2>${state.role === 'supplier' ? 'Djd Traders' : 'BULLA BROTHERS'}</h2><p>${state.role === 'supplier' ? 'Connected retailer' : 'Connected supplier'}</p><div class="call-live"><i class="pulse"></i>${state.callEnded ? 'Call finished' : 'Connected · 04:28'}</div></div><div class="call-controls"><button class="call-control ${state.muted ? 'active' : ''}" data-action="mute"><span class="control-icon">${ic('mute')}</span>${state.muted ? 'Unmute' : 'Mute'}</button><button class="call-control ${state.speaker ? 'active' : ''}" data-action="speaker"><span class="control-icon">${ic('volume')}</span>Speaker</button><button class="call-control ${!state.speaker ? 'active' : ''}" data-action="earpiece"><span class="control-icon">${ic('ear')}</span>Earpiece</button></div><button class="call-end" data-action="end-call" aria-label="End call">${ic('end', 'lg')}</button></section>
  <div class="call-side">${card(`<div class="section-head" style="margin:0"><div><h2 class="card-title">Call controls</h2><p class="card-sub">Audio follows your selected output</p></div>${tag(state.speaker ? 'Speaker on' : 'Earpiece on', 'green')}</div><div class="call-info-row"><span class="tiny muted">Recording for AI order</span><span class="tag amber">Consent required</span></div>`, 'call-info')}
  ${card(`<div class="section-head"><div><h2 class="card-title">Live conversation</h2><p class="card-sub">Captions can help in a noisy shop</p></div><button class="text-link" data-action="captions">${state.captions ? 'Hide' : 'Show'}</button></div>${state.captions ? `<div class="caption-message"><div class="caption-avatar other">DJ</div><div><b>Djd Traders</b><p>“दस बोरी चावल चाहिए, हर बोरी चालीस किलो।”</p><span class="caption-small">04:10</span></div></div><div class="caption-message"><div class="caption-avatar">BB</div><div><b>You</b><p>“Rate ₹340 प्रति किलो है, सही?”</p><span class="caption-small">04:19</span></div></div><div class="caption-message"><div class="caption-avatar other">DJ</div><div><b>Djd Traders</b><p>“हाँ, वही rate रखिए।”</p><span class="caption-small">04:24</span></div></div>` : `<p class="tiny muted">Live captions are hidden for this preview.</p>`}<div class="caption-note">${ic('shield', 'sm')} Captions are a guide. Always verify the transcript and bill after the call.</div>`, 'caption-card')}
  ${card(`<div class="section-head" style="margin:0"><div><h2 class="card-title">After this call</h2><p class="card-sub">If both people consent to recording, review the AI draft before saving.</p></div>${ic('arrow')}</div>`, 'call-tools')}</div></div>`;
}

function billsPage() {
  const bill = demoBills.find(b => b.id === state.selectedBill) ?? demoBills[0];
  return `${pageHead('RETAILER BILL INBOX', 'Your bills, all together', 'Find every confirmation and tax invoice shared by your suppliers.', button('Refresh bills', 'refresh-bills', 'refresh', 'secondary'))}
  <div class="bill-hero"><div><span class="tag green">${ic('bell', 'sm')} NEW BILL</span><h2>Invoice ${demoBills[0].id} has arrived</h2><p>From BULLA BROTHERS · Tap to open the bill and its PDF.</p></div>${button('Open bill', 'open-new-bill', 'arrow')}</div><div class="toolbar"><div class="search-field">${ic('search', 'sm')}<input placeholder="Search supplier, invoice or order" id="bill-search"></div><div class="segmented"><button class="active">All bills</button><button data-action="filter-invoices">Invoices</button><button data-action="filter-confirmations">Confirmations</button></div></div>
  <div class="orders-layout"><div class="bill-list">${demoBills.map(b => `<button class="bill-card ${state.selectedBill === b.id ? 'selected' : ''}" data-bill="${b.id}"><div class="doc-mark">${ic('receipt')}</div><div class="bill-card-main"><b>${b.type} ${b.id}</b><span>${b.sender} · ${b.date}</span></div><div class="bill-card-end"><strong>${money(b.total)}</strong><small>${b.new ? '● New' : 'Received'}</small></div></button>`).join('')}</div>${card(`<div class="doc-head"><div class="doc-mark">${ic('receipt')}</div>${tag(bill.type, bill.type === 'Tax invoice' ? 'blue' : 'green')}</div><div class="invoice-number">${bill.id}</div><div class="doc-client">From ${bill.sender} · ${bill.date}</div><table class="doc-mini-table"><thead><tr><th>Item</th><th>Qty</th><th>Amount</th></tr></thead><tbody><tr><td>Maida</td><td>5 kg</td><td>₹500</td></tr><tr><td>Mustard oil</td><td>2 L</td><td>₹300</td></tr><tr><td>Chilli powder</td><td>1 kg</td><td>₹280</td></tr></tbody></table><div class="doc-total"><span>Total billed</span><strong>${money(bill.total)}</strong></div><div class="doc-actions">${button('Download PDF', 'download', 'download', 'secondary')}${button('Share', 'share', 'send')}</div><p class="summary-note">Preview data only. Real bills will appear here after delivery.</p>`, 'order-document')}</div>`;
}

function retailersPage() {
  return `${pageHead('YOUR NETWORK', 'Connected retailers', 'Find people quickly when creating an order or sending a bill.', button('Add retailer', 'add-retailer', 'plus'))}<div class="toolbar"><div class="search-field">${ic('search', 'sm')}<input placeholder="Search by name or phone" id="network-search"></div>${button('Filters', 'filters', 'filter', 'secondary')}</div><div class="retailer-grid">${demoRetailers.map(r => card(`<div class="row-avatar">${r.initials}</div><h3>${r.name}</h3><p>${r.detail}</p><div class="divider"></div><div class="tiny muted">Recent orders <span class="strong">04</span> · Open balance <span class="strong">₹2,800</span></div>${button('Create order', 'goto-voice', 'arrow', 'secondary')}`, 'retailer-card')).join('')}</div>`;
}
function settingsPage() {
  return `${pageHead('ACCOUNT', 'Business settings', 'The essentials, kept simple and easy to find.')}
  <div class="settings-grid">${card(`<h2 class="card-title">Business profile</h2><p class="card-sub">How your business appears on orders and bills</p><div class="setting-item"><b>Business name</b><small>${state.role === 'supplier' ? 'BULLA BROTHERS' : 'SS Retailer'}</small></div><div class="setting-item"><b>Role</b><small>${state.role === 'supplier' ? 'Supplier' : 'Retailer'}</small></div><div class="setting-item"><b>Billing address</b><small>Jaipur, Rajasthan</small></div>${button('Edit profile', 'edit-profile', 'settings', 'secondary')}`, 'card-pad')}
  ${card(`<h2 class="card-title">Account & notifications</h2><p class="card-sub">Control how you sign in and receive updates</p><div class="setting-item"><b>Sign-in</b><small>Signed in with Google</small></div><div class="setting-item"><b>Bill notifications</b><small>On · alerts for documents sent in app</small></div><div class="setting-item"><b>Call notifications</b><small>On · incoming calls and transcript updates</small></div>${button('Sign out', 'sign-out', '', 'secondary')}`, 'card-pad')}</div>`;
}

function render() {
  if (state.role === 'retailer' && ['voice', 'orders', 'retailers'].includes(state.screen)) state.screen = 'bills';
  if (state.role === 'supplier' && state.screen === 'bills') state.screen = 'orders';
  const views = { home: state.role === 'supplier' ? supplierHome : retailerHome, voice: voicePage, orders: ordersPage,
    calls: callsPage, retailers: retailersPage, bills: billsPage, settings: settingsPage };
  root.innerHTML = shell(views[state.screen]());
  document.title = `${navItems().find(item => item[0] === state.screen)?.[1] ?? 'Overview'} · BoloVyapar design preview`;
}
function notify(text) {
  state.toast = text;
  render();
  clearTimeout(notify.timer);
  notify.timer = setTimeout(() => { state.toast = ''; render(); }, 3100);
}
function updateTotals() {
  const totals = voiceTotals();
  const set = (selector, value) => { const element = document.querySelector(selector); if (element) element.textContent = value; };
  set('#subtotal', money(totals.subtotal));
  set('#discount-value', '−' + money(totals.discount));
  set('#tax-value', '+' + money(totals.tax));
  set('#grand-total', money(totals.total));
  state.items.forEach((item, index) => set(`[data-item-total="${index}"]`, money(Number(item.qty || 0) * Number(item.rate || 0))));
}
function switchScreen(screen) {
  state.screen = screen;
  const url = new URL(location.href); url.searchParams.set('view', screen); url.searchParams.set('role', state.role);
  history.replaceState(null, '', url);
  render(); scrollTo({ top: 0, behavior: 'smooth' });
}
document.addEventListener('click', event => {
  const screen = event.target.closest('[data-screen]');
  if (screen) { switchScreen(screen.dataset.screen); return; }
  const role = event.target.closest('[data-role]');
  if (role) { state.role = role.dataset.role; switchScreen('home'); return; }
  const retailer = event.target.closest('[data-retailer]');
  if (retailer) { state.selectedRetailer = retailer.dataset.retailer; state.retailerSearch = ''; render(); return; }
  const order = event.target.closest('[data-order]');
  if (order) { state.selectedOrder = order.dataset.order; render(); return; }
  const bill = event.target.closest('[data-bill]');
  if (bill) { state.selectedBill = bill.dataset.bill; render(); return; }
  const filter = event.target.closest('[data-filter]');
  if (filter) { state.orderFilter = filter.dataset.filter; render(); return; }
  const action = event.target.closest('[data-action]')?.dataset.action;
  if (!action) return;
  if (action.startsWith('goto-')) { switchScreen(action.slice(5)); return; }
  if (action === 'switch-role') { state.role = state.role === 'supplier' ? 'retailer' : 'supplier'; switchScreen('home'); return; }
  if (action === 'record') { if (!state.recording) state.recording = true; else state.paused = !state.paused; render(); return; }
  if (action === 'mute') { state.muted = !state.muted; render(); return; }
  if (action === 'speaker') { state.speaker = !state.speaker; render(); return; }
  if (action === 'earpiece') { state.speaker = false; render(); return; }
  if (action === 'captions') { state.captions = !state.captions; render(); return; }
  if (action === 'end-call') { state.callEnded = true; notify('Demo call ended. No real call was placed.'); return; }
  if (action === 'open-new-bill') { state.selectedBill = demoBills[0].id; render(); return; }
  const copy = { 'confirm-order': 'Design preview only — no order was confirmed.', 'save-draft': 'Design preview only — no draft was saved.',
    download: 'Design preview only — no PDF was downloaded.', share: 'Design preview only — no bill was shared.',
    upload: 'Audio upload will be available in the app.', notifications: 'Bill and call alerts will appear here.',
    help: 'This preview shows the proposed visual direction.', 'recent-calls': 'Recent calls will appear here.',
    'refresh-bills': 'This preview uses sample bills.', 'add-retailer': 'Retailer setup stays in the real app.',
    filters: 'Filter controls will be connected in the app.', 'edit-profile': 'Profile editing stays in the real app.',
    'sign-out': 'This is only a preview; no account is signed in.', 'filter-invoices': 'Invoice filter preview.',
    'filter-confirmations': 'Confirmation filter preview.' };
  notify(copy[action] ?? 'This is a design preview.');
});
document.addEventListener('input', event => {
  const target = event.target;
  if (target.id === 'discount') { state.discount = Math.min(100, Math.max(0, Number(target.value) || 0)); updateTotals(); return; }
  if (target.id === 'gst') { state.gst = Math.min(100, Math.max(0, Number(target.value) || 0)); updateTotals(); return; }
  if (target.dataset.item !== undefined) {
    const item = state.items[Number(target.dataset.item)];
    if (item) item[target.dataset.key] = target.dataset.key === 'name' ? target.value : Math.max(0, Number(target.value) || 0);
    updateTotals(); return;
  }
  if (target.id === 'retailer-search') {
    state.retailerSearch = target.value;
    const result = document.getElementById('retailer-results');
    if (result) result.innerHTML = demoRetailers.filter(r => r.name.toLowerCase().includes(target.value.toLowerCase()))
      .map(r => `<button class="retailer-result" data-retailer="${esc(r.name)}">${esc(r.name)} · ${r.detail}</button>`).join('');
  }
  if (target.id === 'order-search') document.querySelectorAll('.order-list-row').forEach(row => {
    row.style.display = row.textContent.toLowerCase().includes(target.value.toLowerCase()) ? '' : 'none';
  });
  if (target.id === 'bill-search') document.querySelectorAll('.bill-card').forEach(row => {
    row.style.display = row.textContent.toLowerCase().includes(target.value.toLowerCase()) ? '' : 'none';
  });
  if (target.id === 'network-search') document.querySelectorAll('.retailer-card').forEach(row => {
    row.style.display = row.textContent.toLowerCase().includes(target.value.toLowerCase()) ? '' : 'none';
  });
});
render();
