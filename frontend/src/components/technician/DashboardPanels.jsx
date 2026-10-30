import React, { useCallback, useEffect, useRef, useState } from 'react';
import { cssValue } from '../../utils/cssValue';
import API from '../../services/api';
const formatPay = (pay = {}) => {
  const dollars = value => `$${Number(value || 0).toLocaleString()}`;
  if (pay.type === 'hourly') return `${dollars(pay.hourlyRate)}/hour${pay.maxHours ? ` · up to ${pay.maxHours} hours` : ''}`;
  if (pay.type === 'perDevice') return `${dollars(pay.perDeviceRate)}/device${pay.maxDevices ? ` · up to ${pay.maxDevices} devices` : ''}`;
  if (pay.type === 'blended') return `${dollars(pay.blendedFixedAmount)} fixed (${pay.blendedFixedHours || 0} hours) + ${dollars(pay.blendedHourlyRate)}/additional hour`;
  return `${dollars(pay.fixedAmount)} fixed`;
};

// ─── tiny helpers ──────────────────────────────────────────────────────────────
const formatDuration = (minutes) => {
  if (minutes == null) return null;
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m > 0 ? `${h}h ${m}min` : `${h}h`;
};

const fmtDT = (dt) => {
  if (!dt) return '—';
  return new Date(dt).toLocaleString('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
};



// ─── charge status badge ───────────────────────────────────────────────────────
const chargeStatusBadge = (status) => {
  const map = {
    pending:   { color: '#b45309', bg: 'rgba(234,179,8,0.15)', label: '⏳ Pending Review' },
    accepted:  { color: '#16a34a', bg: 'rgba(22,163,74,0.12)', label: '✓ Accepted' },
    rejected:  { color: '#dc3545', bg: 'rgba(220,53,69,0.1)',  label: '✗ Rejected' },
    countered: { color: '#2563eb', bg: 'rgba(37,99,235,0.1)',  label: '↔ Counter Offered' },
  };
  const s = map[status] || { color: '#6c757d', bg: 'rgba(108,117,125,0.1)', label: status };
  return <span className="ui-techniciandashboard-1" style={{ "--ui-techniciandashboard-1-background": cssValue(s.bg, "background"), "--ui-techniciandashboard-1-color": cssValue(s.color, "color") }}>{s.label}</span>;
};

// ─── request status badge ──────────────────────────────────────────────────────
const reqStatusBadge = (status) => {
  const map = {
    accepted:      { color: '#16a34a', bg: 'rgba(22,163,74,0.12)' },
    rejected:      { color: '#dc3545', bg: 'rgba(220,53,69,0.1)' },
    'counter-offer': { color: '#b45309', bg: 'rgba(234,179,8,0.15)' },
    pending:       { color: '#6c757d', bg: 'rgba(108,117,125,0.1)' },
  };
  const s = map[status] || map.pending;
  const label = status ? status.charAt(0).toUpperCase() + status.slice(1) : 'Pending';
  return <span className="ui-techniciandashboard-2" style={{ "--ui-techniciandashboard-2-background": cssValue(s.bg, "background"), "--ui-techniciandashboard-2-color": cssValue(s.color, "color") }}>{label}</span>;
};

// ─── CHARGE_LABELS ─────────────────────────────────────────────────────────────
const CHARGE_LABELS = ['Gas', 'Toll', 'Travel', 'Spare Parts', 'Extra Labor', 'Other'];

// ─── RequestJobModal ───────────────────────────────────────────────────────────
const RequestJobModal = ({ job, onClose, onSuccess }) => {
  const [note, setNote] = useState('');
  const [fixedPrice, setFixed] = useState('');
  const [charges, setCharges] = useState([]);
  const [saving, setSaving] = useState(false);

  const addCharge = () =>
    setCharges((p) => [...p, { label: CHARGE_LABELS[0], description: '', amount: '' }]);

  const updateCharge = (i, field, value) =>
    setCharges((p) => p.map((c, idx) => (idx === i ? { ...c, [field]: value } : c)));

  const removeCharge = (i) =>
    setCharges((p) => p.filter((_, idx) => idx !== i));

  const submit = async () => {
    setSaving(true);
    try {
      const body = { note };
      if (fixedPrice && Number(fixedPrice) > 0) body.fixedPrice = Number(fixedPrice);
      if (charges.length > 0) {
        for (const c of charges) {
          if (!c.amount || Number(c.amount) <= 0) {
            alert(`Enter a valid amount for "${c.label}"`);
            setSaving(false);
            return;
          }
        }
        body.charges = charges.map((c) => ({
          label: c.label, description: c.description, amount: Number(c.amount),
        }));
      }
      const { data } = await API.post(`/technician/jobs/${job._id}/request`, body);
      if (data.success) { onSuccess(data.message); onClose(); }
      else alert(data.message || 'Failed');
    } catch (err) {
      alert(err.response?.data?.message || 'Failed to send request');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="ui-techniciandashboard-3"

      onClick={onClose}
    >
      <div className="ui-techniciandashboard-4"

        onClick={(e) => e.stopPropagation()}
      >
        <div className="ui-techniciandashboard-5" >
          <h5 className="ui-techniciandashboard-6" >Request: {job.title}</h5>
          <button className="ui-techniciandashboard-7" onClick={onClose} >✕</button>
        </div>

        <div className="ui-techniciandashboard-8" >
          Job budget: <strong className="ui-techniciandashboard-9" >₹{job.budget}</strong> &nbsp;·&nbsp; {job.location}
        </div>

        <label className="ui-techniciandashboard-10" >
          Your Message (optional)
        </label>
        <textarea className="ui-techniciandashboard-11" rows={2} value={note} onChange={(e) => setNote(e.target.value)}
          placeholder="E.g. I have 5 years of experience in this area"

        />

        <label className="ui-techniciandashboard-12" >
          Your Proposed Fixed Price (optional — leave blank to accept job budget)
        </label>
        <div className="ui-techniciandashboard-13" >
          <span className="ui-techniciandashboard-14" >₹</span>
          <input className="ui-techniciandashboard-15" type="number" min="0" value={fixedPrice} onChange={(e) => setFixed(e.target.value)}
            placeholder={`${job.budget} (job budget)`}
             />
        </div>

        <div className="ui-techniciandashboard-16" >
          <label className="ui-techniciandashboard-17" >Additional Charges (optional)</label>
          <button className="ui-techniciandashboard-18" onClick={addCharge} style={{ "--ui-techniciandashboard-18-background": cssValue(false ? "var(--ui-color-29)" : "var(--ui-color-85)", "background"), "--ui-techniciandashboard-18-cursor": cssValue(false ? 'not-allowed' : 'pointer', "cursor"), "--ui-techniciandashboard-18-opacity": cssValue(false ? 0.7 : 1, "opacity") }}>+ Add Charge</button>
        </div>

        {charges.map((c, i) => (
          <div className="ui-techniciandashboard-19" key={i} >
            <div className="ui-techniciandashboard-20" >
              <select className="ui-techniciandashboard-21" value={c.label} onChange={(e) => updateCharge(i, 'label', e.target.value)}
                >
                {CHARGE_LABELS.map((l) => <option key={l}>{l}</option>)}
              </select>
              <div className="ui-techniciandashboard-22" >
                <span className="ui-techniciandashboard-23" >₹</span>
                <input className="ui-techniciandashboard-24" type="number" min="1" value={c.amount} onChange={(e) => updateCharge(i, 'amount', e.target.value)}
                  placeholder="0.00"
                   />
              </div>
              <button className="ui-techniciandashboard-25" onClick={() => removeCharge(i)}
                >✕</button>
            </div>
            <input className="ui-techniciandashboard-26" value={c.description} onChange={(e) => updateCharge(i, 'description', e.target.value)}
              placeholder="Description (optional)"
               />
          </div>
        ))}

        <div className="ui-techniciandashboard-27" >
          <button className="ui-techniciandashboard-28" onClick={onClose} >Cancel</button>
          <button className="ui-techniciandashboard-29" onClick={submit} disabled={saving} style={{ "--ui-techniciandashboard-29-background": cssValue(saving ? "var(--ui-color-29)" : "var(--ui-color-83)", "background"), "--ui-techniciandashboard-29-cursor": cssValue(saving ? 'not-allowed' : 'pointer', "cursor"), "--ui-techniciandashboard-29-opacity": cssValue(saving ? 0.7 : 1, "opacity") }}>
            {saving ? 'Sending…' : 'Send Request'}
          </button>
        </div>
      </div>
    </div>
  );
};

// ─── SubmitChargesModal ────────────────────────────────────────────────────────
// POST /technician/requests/:requestId/charges
const SubmitChargesModal = ({ requestId, onClose, onSuccess }) => {
  const [charges, setCharges] = useState([{ label: CHARGE_LABELS[0], description: '', amount: '' }]);
  const [saving, setSaving] = useState(false);

  const addCharge = () =>
    setCharges((p) => [...p, { label: CHARGE_LABELS[0], description: '', amount: '' }]);

  const updateCharge = (i, field, value) =>
    setCharges((p) => p.map((c, idx) => (idx === i ? { ...c, [field]: value } : c)));

  const removeCharge = (i) =>
    setCharges((p) => p.filter((_, idx) => idx !== i));

  const submit = async () => {
    for (const c of charges) {
      if (!c.amount || Number(c.amount) <= 0) {
        alert(`Enter a valid amount for "${c.label}"`);
        return;
      }
    }
    setSaving(true);
    try {
      const body = {
        charges: charges.map((c) => ({
          label: c.label, description: c.description || '', amount: Number(c.amount),
        })),
      };
      const { data } = await API.post(`/technician/requests/${requestId}/charges`, body);
      if (data.success) { onSuccess(data.message || 'Charges submitted!'); onClose(); }
      else alert(data.message || 'Failed');
    } catch (err) {
      alert(err.response?.data?.message || 'Failed to submit charges');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="ui-techniciandashboard-30"

      onClick={onClose}
    >
      <div className="ui-techniciandashboard-31"

        onClick={(e) => e.stopPropagation()}
      >
        <div className="ui-techniciandashboard-32" >
          <h5 className="ui-techniciandashboard-33" >Submit Additional Charges</h5>
          <button className="ui-techniciandashboard-34" onClick={onClose} >✕</button>
        </div>
        <p className="ui-techniciandashboard-35" >
          List any extra costs you incurred for this job. Admin will review and approve each charge.
        </p>

        {charges.map((c, i) => (
          <div className="ui-techniciandashboard-36" key={i} >
            <div className="ui-techniciandashboard-37" >
              <select className="ui-techniciandashboard-38" value={c.label} onChange={(e) => updateCharge(i, 'label', e.target.value)}
                >
                {CHARGE_LABELS.map((l) => <option key={l}>{l}</option>)}
              </select>
              <div className="ui-techniciandashboard-39" >
                <span className="ui-techniciandashboard-40" >₹</span>
                <input className="ui-techniciandashboard-41" type="number" min="1" value={c.amount} onChange={(e) => updateCharge(i, 'amount', e.target.value)}
                  placeholder="0.00"
                   />
              </div>
              {charges.length > 1 && (
                <button className="ui-techniciandashboard-42" onClick={() => removeCharge(i)}
                  >✕</button>
              )}
            </div>
            <input className="ui-techniciandashboard-43" value={c.description} onChange={(e) => updateCharge(i, 'description', e.target.value)}
              placeholder="Description (optional)"
               />
          </div>
        ))}

        <button className="ui-techniciandashboard-44" onClick={addCharge} style={{ "--ui-techniciandashboard-44-background": cssValue(false ? "var(--ui-color-29)" : "var(--ui-color-85)", "background"), "--ui-techniciandashboard-44-cursor": cssValue(false ? 'not-allowed' : 'pointer', "cursor"), "--ui-techniciandashboard-44-opacity": cssValue(false ? 0.7 : 1, "opacity") }}>
          + Add Another Charge
        </button>

        <div className="ui-techniciandashboard-45" >
          <button className="ui-techniciandashboard-46" onClick={onClose} >Cancel</button>
          <button className="ui-techniciandashboard-47" onClick={submit} disabled={saving} style={{ "--ui-techniciandashboard-47-background": cssValue(saving ? "var(--ui-color-29)" : "var(--ui-color-83)", "background"), "--ui-techniciandashboard-47-cursor": cssValue(saving ? 'not-allowed' : 'pointer', "cursor"), "--ui-techniciandashboard-47-opacity": cssValue(saving ? 0.7 : 1, "opacity") }}>
            {saving ? 'Submitting…' : 'Submit Charges'}
          </button>
        </div>
      </div>
    </div>
  );
};

// ─── JobDetailModal ────────────────────────────────────────────────────────────
// GET /technician/details/:jobId
const JobDetailModal = ({ jobId, onClose }) => {
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      try {
        const { data } = await API.get(`/technician/details/${jobId}`);
        if (!cancelled && data.success) setDetail(data.data);
      } catch (err) {
        console.error(err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    load();
    return () => { cancelled = true; };
  }, [jobId]);

  const job = detail?.job;

  return (
    <div className="ui-techniciandashboard-48"

      onClick={onClose}
    >
      <div className="ui-techniciandashboard-49"

        onClick={(e) => e.stopPropagation()}
      >
        <div className="ui-techniciandashboard-50" >
          <h5 className="ui-techniciandashboard-51" >Job Details</h5>
          <button className="ui-techniciandashboard-52" onClick={onClose} >✕</button>
        </div>

        {loading && <div className="ui-techniciandashboard-53" >Loading…</div>}

        {!loading && !job && (
          <div className="ui-techniciandashboard-54" >Job not found.</div>
        )}

        {!loading && job && (
          <>
            <div className="ui-techniciandashboard-55" >
              <div className="ui-techniciandashboard-56" >{job.title}</div>
              <div className="ui-techniciandashboard-57" >
                {job.category || '—'} · {job.location || '—'}
              </div>
              {job.description && (
                <p className="ui-techniciandashboard-58" >{job.description}</p>
              )}
              <div className="ui-techniciandashboard-59" >
                <span>💰 Budget: <strong className="ui-techniciandashboard-60" >₹{Number(job.budget || 0).toLocaleString()}</strong></span>
                {job.estimatedTime && <span>⏱ Est. time: <strong>{job.estimatedTime}</strong></span>}
                {job.serviceDate && <span>📅 Service: <strong>{fmtDT(job.serviceDate)}</strong></span>}
                <span>Status: {reqStatusBadge(job.status)}</span>
                {job.technicianRating?.score && <span>★ Work order rating: {job.technicianRating.score}/5</span>}
              </div>
            </div>

            {job.assignedTechnician && (
              <div className="ui-techniciandashboard-61" >
                <div className="ui-techniciandashboard-62" >Assigned Technician</div>
                <div className="ui-techniciandashboard-63" >
                  <strong>{job.assignedTechnician.name || 'Technician'}</strong>
                  {job.assignedTechnician.phone && <div>📞 {job.assignedTechnician.phone}</div>}
                  {job.assignedTechnician.email && <div>✉️ {job.assignedTechnician.email}</div>}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};

// ─── CounterOfferBubble — rich card inside the chat for counter-offer entries ──
const CounterOfferBubble = ({ msg, isMe }) => {
  const [chargesOpen, setChargesOpen] = useState(false);
  const hasCharges = Array.isArray(msg.charges) && msg.charges.length > 0;
  const chargesTotal = hasCharges
    ? msg.charges.reduce((s, c) => s + Number(c.amount || 0), 0)
    : 0;
  const fixedOnly = (msg.counterAmount || 0) - chargesTotal;

  const statusCfg = {
    pending:    { color: '#b45309',  bg: 'rgba(234,179,8,0.15)',    label: '⏳ Awaiting Response' },
    accepted:   { color: '#16a34a',  bg: 'rgba(22,163,74,0.12)',    label: '✓ Accepted' },
    rejected:   { color: '#dc3545',  bg: 'rgba(220,53,69,0.1)',     label: '✗ Rejected' },
    superseded: { color: '#6c757d',  bg: 'rgba(108,117,125,0.08)',  label: '↻ Superseded' },
  };
  const sc = statusCfg[msg.status] || statusCfg.pending;

  const bubbleBg    = isMe ? '#1a1208' : '#f0f4ff';
  const textColor   = isMe ? '#fff'    : '#1a1208';
  const accentColor = isMe ? '#d4a050' : '#2563eb';
  const borderColor = isMe ? 'transparent' : 'rgba(37,99,235,0.18)';
  const dividerColor= isMe ? 'rgba(255,255,255,0.12)' : 'rgba(37,99,235,0.12)';
  const mutedColor  = isMe ? 'rgba(255,255,255,0.6)'  : '#6c757d';

  return (
    <div className="ui-techniciandashboard-82" style={{ "--ui-techniciandashboard-82-background": cssValue(bubbleBg, "background"), "--ui-techniciandashboard-82-border": cssValue(`1px solid ${borderColor}`, "border"), "--ui-techniciandashboard-82-border-radius": cssValue(isMe ? '14px 14px 2px 14px' : '14px 14px 14px 2px', "borderRadius"), "--ui-techniciandashboard-82-color": cssValue(textColor, "color") }}>
      {/* sender label */}
      <div className="ui-techniciandashboard-83" style={{ "--ui-techniciandashboard-83-color": cssValue(accentColor, "color") }}>
        {isMe ? '🔧 You' : '👤 Admin'} · Counter Offer
      </div>

      {/* fixed / base price — always shown prominently */}
      <div className="ui-techniciandashboard-84" style={{ "--ui-techniciandashboard-84-border-bottom": cssValue(`1px solid ${dividerColor}`, "borderBottom") }}>
        <span className="ui-techniciandashboard-85" style={{ "--ui-techniciandashboard-85-color": cssValue(mutedColor, "color") }}>
          {hasCharges ? 'Base Fixed Price' : 'Counter Amount'}
        </span>
        <span className="ui-techniciandashboard-86" style={{ "--ui-techniciandashboard-86-color": cssValue(isMe ? "var(--ui-color-278)" : "var(--ui-color-96)", "color") }}>
          ${Number(hasCharges ? fixedOnly : (msg.counterAmount || msg.counterOffer || 0)).toLocaleString()}
        </span>
      </div>

      {/* additional charges — collapsible toggle */}
      {hasCharges && (
        <div className="ui-techniciandashboard-87" >
          <button className="ui-techniciandashboard-88"
            onClick={() => setChargesOpen((p) => !p)}
            style={{ "--ui-techniciandashboard-88-color": cssValue(textColor, "color") }}
          >
            <span className="ui-techniciandashboard-89" >
              Additional Charges ({msg.charges.length})
            </span>
            <span className="ui-techniciandashboard-90" >
              <span className="ui-techniciandashboard-91" style={{ "--ui-techniciandashboard-91-color": cssValue(isMe ? "var(--ui-color-278)" : "var(--ui-color-96)", "color") }}>
                +${chargesTotal.toLocaleString()}
              </span>
              <span className="ui-techniciandashboard-92" style={{ "--ui-techniciandashboard-92-color": cssValue(mutedColor, "color") }}>{chargesOpen ? '▲' : '▼'}</span>
            </span>
          </button>

          {chargesOpen && (
            <div className="ui-techniciandashboard-93" >
              {msg.charges.map((c, i) => {
                const chargeStatusMap = {
                  accepted:  { color: '#16a34a', label: '✓' },
                  rejected:  { color: '#dc3545', label: '✗' },
                  countered: { color: '#2563eb', label: '↔' },
                };
                const cs = chargeStatusMap[c.status] || null;
                return (
                  <div className="ui-techniciandashboard-94" key={i} style={{ "--ui-techniciandashboard-94-background": cssValue(isMe ? "var(--ui-color-279)" : "var(--ui-color-280)", "background") }}>
                    <div>
                      <span className="ui-techniciandashboard-95" >{c.label}</span>
                      {c.description && (
                        <span className="ui-techniciandashboard-96" style={{ "--ui-techniciandashboard-96-color": cssValue(mutedColor, "color") }}>
                          {c.description}
                        </span>
                      )}
                    </div>
                    <div className="ui-techniciandashboard-97" >
                      {cs && (
                        <span className="ui-techniciandashboard-98" style={{ "--ui-techniciandashboard-98-color": cssValue(cs.color, "color") }}>{cs.label}</span>
                      )}
                      {c.agreedAmount != null && c.agreedAmount !== c.amount ? (
                        <span>
                          <span className="ui-techniciandashboard-99" style={{ "--ui-techniciandashboard-99-color": cssValue(mutedColor, "color") }}>
                            ${Number(c.amount).toLocaleString()}
                          </span>
                          {' '}
                          <span className="ui-techniciandashboard-100" >
                            ${Number(c.agreedAmount).toLocaleString()}
                          </span>
                        </span>
                      ) : (
                        <span className="ui-techniciandashboard-101" >₹{Number(c.amount).toLocaleString()}</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* total line */}
      <div className="ui-techniciandashboard-102" style={{ "--ui-techniciandashboard-102-border-top": cssValue(`1px solid ${dividerColor}`, "borderTop") }}>
        <span className="ui-techniciandashboard-103" >Total</span>
        <span className="ui-techniciandashboard-104" style={{ "--ui-techniciandashboard-104-color": cssValue(isMe ? "var(--ui-color-278)" : "var(--ui-color-96)", "color") }}>
          ${Number(msg.counterAmount || msg.counterOffer || 0).toLocaleString()}
        </span>
      </div>

      {/* proposal text */}
      {msg.message && !msg.message.startsWith('Counter offer:') && (
        <div className="ui-techniciandashboard-105" style={{ "--ui-techniciandashboard-105-color": cssValue(mutedColor, "color"), "--ui-techniciandashboard-105-border-top": cssValue(`1px solid ${dividerColor}`, "borderTop") }}>
          "{msg.message.replace(/Counter offer: \$[\d,]+\.?\s*/i, '').replace(/Additional charges:.*$/i, '').trim()}"
        </div>
      )}

      {/* entry status badge */}
      <div className="ui-techniciandashboard-106" >
        <span className="ui-techniciandashboard-107" style={{ "--ui-techniciandashboard-107-background": cssValue(isMe ? "var(--ui-color-281)" : sc.bg, "background"), "--ui-techniciandashboard-107-color": cssValue(isMe ? sc.color : sc.color, "color") }}>
          {sc.label}
        </span>
        <span className="ui-techniciandashboard-108" style={{ "--ui-techniciandashboard-108-color": cssValue(mutedColor, "color") }}>
          {msg.createdAt ? new Date(msg.createdAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : ''}
        </span>
      </div>
    </div>
  );
};

// ─── AcceptRejectBubble — shows when one side accepted/rejected an entry ───────
const AcceptRejectBubble = ({ msg, isMe }) => {
  const isAccept = msg.type === 'accept';
  return (
    <div className="ui-techniciandashboard-109" style={{ "--ui-techniciandashboard-109-border-radius": cssValue(isMe ? '12px 12px 2px 12px' : '12px 12px 12px 2px', "borderRadius"), "--ui-techniciandashboard-109-background": cssValue(isAccept ? isMe ? "var(--ui-color-282)" : "var(--ui-color-104)" : isMe ? "var(--ui-color-283)" : "var(--ui-color-103)", "background"), "--ui-techniciandashboard-109-border": cssValue(`1px solid ${isAccept ? 'rgba(22,163,74,0.3)' : 'rgba(220,53,69,0.25)'}`, "border"), "--ui-techniciandashboard-109-color": cssValue(isAccept ? "var(--ui-color-90)" : "var(--ui-color-30)", "color") }}>
      <div className="ui-techniciandashboard-110" >
        {isMe ? '🔧 You' : '👤 Admin'}
      </div>
      {isAccept ? '✓ Accepted the counter-offer' : '✗ Rejected the counter-offer'}
      {msg.message && msg.message !== 'Admin accepted the counter-offer.' &&
        msg.message !== 'Technician accepted the counter-offer.' && (
        <div className="ui-techniciandashboard-111" >
          {msg.message}
        </div>
      )}
      <div className="ui-techniciandashboard-112" >
        {msg.createdAt ? new Date(msg.createdAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : ''}
      </div>
    </div>
  );
};
const TechNegotiationHistory = ({ history }) => {
  const [open, setOpen] = useState(false);
  if (!history || history.length === 0) return null;
  return (
    <div className="ui-techniciandashboard-113" >
      <button className="ui-techniciandashboard-114"
        onClick={() => setOpen((p) => !p)}

      >
        {open ? '▲' : '▼'} {open ? 'Hide' : 'View'} negotiation history ({history.length} rounds)
      </button>
      {open && (
        <div className="ui-techniciandashboard-115" >
          {history.map((h, i) => {
            const isMe = h.actor === 'technician';
            const actionColor = h.action === 'accept' ? '#16a34a'
              : h.action === 'reject' ? '#dc3545'
              : h.action === 'submit' ? '#A5732F'
              : '#2563eb';
            const actionLabel = h.action === 'submit'  ? '📤 You submitted'
              : h.action === 'accept'  ? '✓ Accepted'
              : h.action === 'reject'  ? '✕ Rejected'
              : isMe ? '↔ You countered' : '↔ Admin countered';
            return (
              <div className="ui-techniciandashboard-116" key={i} style={{ "--ui-techniciandashboard-116-background": cssValue(isMe ? "var(--ui-color-284)" : "var(--ui-color-285)", "background"), "--ui-techniciandashboard-116-border": cssValue(`1px solid ${isMe ? 'rgba(165,115,47,0.15)' : 'rgba(37,99,235,0.12)'}`, "border") }}>
                <div className="ui-techniciandashboard-117" >
                  <span className="ui-techniciandashboard-118" style={{ "--ui-techniciandashboard-118-color": cssValue(isMe ? "var(--ui-color-85)" : "var(--ui-color-96)", "color") }}>
                    {isMe ? '🔧 You' : '👤 Admin'}
                  </span>
                  <span className="ui-techniciandashboard-119" >
                    {h.createdAt ? new Date(h.createdAt).toLocaleString('en-IN', {
                      day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
                    }) : ''}
                  </span>
                </div>
                <div className="ui-techniciandashboard-120" >
                  <span className="ui-techniciandashboard-121" style={{ "--ui-techniciandashboard-121-color": cssValue(actionColor, "color") }}>{actionLabel}</span>
                  {h.amount != null && (
                    <span className="ui-techniciandashboard-122" >
                      ${Number(h.amount).toLocaleString()}
                    </span>
                  )}
                </div>
                {h.note && (
                  <div className="ui-techniciandashboard-123" >
                    "{h.note}"
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

// ─── ChargesInvoicePanel ───────────────────────────────────────────────────────
const ChargesInvoicePanel = ({ requestId, onUpdate, refreshKey = 0 }) => {
  const [data, setData]           = useState(null);
  const [loading, setLoading]     = useState(true);
  const [responding, setResponding] = useState(null); // chargeId being responded to

  // Per-charge inline re-counter form state
  const [counterOpen, setCounterOpen]     = useState({}); // chargeId → bool
  const [counterAmounts, setCounterAmounts] = useState({}); // chargeId → string
  const [counterNotes, setCounterNotes]   = useState({}); // chargeId → string

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await API.get(`/technician/requests/${requestId}/status`);
      setData(res.data.data);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, [requestId]);

  useEffect(() => { load(); }, [load, refreshKey]);

  // Submit accept or re-counter to backend
  const respond = async (chargeId, action, amount = null, note = '') => {
    setResponding(chargeId);
    try {
      const body = { action, note: note ? note.trim() : '' };
      if (action === 'counter') {
        if (!amount || isNaN(amount) || Number(amount) <= 0) {
          alert('Please enter a valid counter-offer amount.');
          setResponding(null);
          return;
        }
        body.amount = Number(amount);
      }
      const { data: res } = await API.patch(`/technician/charges/${chargeId}/respond`, body);
      if (res.success) {
        // Close inline form and reset inputs
        setCounterOpen((p) => ({ ...p, [chargeId]: false }));
        setCounterAmounts((p) => ({ ...p, [chargeId]: '' }));
        setCounterNotes((p) => ({ ...p, [chargeId]: '' }));
        await load();
        onUpdate?.();
      } else {
        alert(res.message || 'Failed');
      }
    } catch (err) {
      alert(err.response?.data?.message || 'Failed');
    } finally {
      setResponding(null);
    }
  };

  if (loading) {
    return (
      <div className="ui-techniciandashboard-124" >
        Loading charges…
      </div>
    );
  }
  if (!data) return null;

  const { charges, summary, nextAction, invoice } = data;
  const allCharges = charges?.all || [];
  const hasInvoice = !!invoice;

  return (
    <div className="ui-techniciandashboard-125" >

      {/* ── Next-action hint ── */}
      {nextAction && (
        <div className="ui-techniciandashboard-126" >
          💡 {nextAction}
        </div>
      )}

      {/* ── Summary badges ── */}
      {allCharges.length > 0 && (
        <div className="ui-techniciandashboard-127" >
          {summary.pendingAdminReview > 0 && (
            <span className="ui-techniciandashboard-128" >⏳ {summary.pendingAdminReview} pending review</span>
          )}
          {summary.awaitingYourReply > 0 && (
            <span className="ui-techniciandashboard-129" >↔ {summary.awaitingYourReply} need your reply</span>
          )}
          {summary.accepted > 0 && (
            <span className="ui-techniciandashboard-130" >✓ {summary.accepted} accepted</span>
          )}
          {summary.rejected > 0 && (
            <span className="ui-techniciandashboard-131" >✗ {summary.rejected} rejected</span>
          )}
        </div>
      )}

      {/* ── Charge cards ── */}
      {allCharges.length === 0 ? (
        <div className="ui-techniciandashboard-132" >
          No additional charges submitted.
        </div>
      ) : (
        allCharges.map((c) => {
          const myTurn  = c.status === 'countered' && c.pendingWith === 'technician';
          const adminTurn = c.status === 'countered' && c.pendingWith === 'admin';
          const busy    = responding === c._id;
          const showInlineCounter = counterOpen[c._id];

          return (
            <div className="ui-techniciandashboard-133" key={c._id} >

              {/* ── Charge header: label + original asked amount ── */}
              <div className="ui-techniciandashboard-134" >
                <div>
                  <div className="ui-techniciandashboard-135" >{c.label}</div>
                  {c.description && (
                    <div className="ui-techniciandashboard-136" >{c.description}</div>
                  )}
                </div>
                <div className="ui-techniciandashboard-137" >
                  <div className="ui-techniciandashboard-138" >
                    Asked: ${Number(c.requestedAmount).toLocaleString()}
                  </div>
                  {c.status === 'accepted' && c.agreedAmount != null && (
                    <div className="ui-techniciandashboard-139" >
                      ✓ Final: ${Number(c.agreedAmount).toLocaleString()}
                    </div>
                  )}
                </div>
              </div>

              {/* ── Status badge ── */}
              <div className="ui-techniciandashboard-140" >{chargeStatusBadge(c.status)}</div>

              {/* ── Admin's active counter-offer (your turn to respond) ── */}
              {myTurn && c.adminCounterAmount > 0 && (
                <div className="ui-techniciandashboard-141" >
                  <div className="ui-techniciandashboard-142" >
                    Admin counter-offer: ${Number(c.adminCounterAmount).toLocaleString()}
                  </div>
                  {c.adminNote && (
                    <div className="ui-techniciandashboard-143" >
                      "{c.adminNote}"
                    </div>
                  )}

                  {/* Accept / Re-counter buttons (hidden when inline form is open) */}
                  {!showInlineCounter && (
                    <div className="ui-techniciandashboard-144" >
                      <button className="ui-techniciandashboard-145"
                        disabled={busy}
                        onClick={() => respond(c._id, 'accept')}
                        style={{ "--ui-techniciandashboard-145-background": cssValue(busy ? "var(--ui-color-29)" : "var(--ui-color-90)", "background"), "--ui-techniciandashboard-145-cursor": cssValue(busy ? 'not-allowed' : 'pointer', "cursor"), "--ui-techniciandashboard-145-opacity": cssValue(busy ? 0.7 : 1, "opacity") }}
                      >
                        {busy ? '…' : `✓ Accept $${Number(c.adminCounterAmount).toLocaleString()}`}
                      </button>
                      <button className="ui-techniciandashboard-146"
                        disabled={busy}
                        onClick={() => {
                          setCounterAmounts((p) => ({ ...p, [c._id]: String(c.adminCounterAmount || '') }));
                          setCounterOpen((p) => ({ ...p, [c._id]: true }));
                        }}
                        style={{ "--ui-techniciandashboard-146-background": cssValue(busy ? "var(--ui-color-29)" : "var(--ui-color-96)", "background"), "--ui-techniciandashboard-146-cursor": cssValue(busy ? 'not-allowed' : 'pointer', "cursor"), "--ui-techniciandashboard-146-opacity": cssValue(busy ? 0.7 : 1, "opacity") }}
                      >
                        ↔ Re-counter
                      </button>
                    </div>
                  )}

                  {/* Inline re-counter form */}
                  {showInlineCounter && (
                    <div className="ui-techniciandashboard-147" >
                      <div className="ui-techniciandashboard-148" >
                        Your counter-offer for "{c.label}"
                        <span className="ui-techniciandashboard-149" >
                          (admin offered ${Number(c.adminCounterAmount).toLocaleString()})
                        </span>
                      </div>
                      <div className="ui-techniciandashboard-150" >
                        <div className="ui-techniciandashboard-151" >
                          <span className="ui-techniciandashboard-152" >₹</span>
                          <input className="ui-techniciandashboard-153"
                            type="number"
                            min="1"
                            placeholder="Your amount"
                            value={counterAmounts[c._id] || ''}
                            onChange={(e) => setCounterAmounts((p) => ({ ...p, [c._id]: e.target.value }))}

                          />
                        </div>
                        <button className="ui-techniciandashboard-154"
                          disabled={busy || !counterAmounts[c._id] || Number(counterAmounts[c._id]) <= 0}
                          onClick={() => respond(c._id, 'counter', counterAmounts[c._id], counterNotes[c._id] || '')}
                          style={{ "--ui-techniciandashboard-154-background": cssValue(busy || !counterAmounts[c._id] || Number(counterAmounts[c._id]) <= 0 ? "var(--ui-color-29)" : "var(--ui-color-96)", "background"), "--ui-techniciandashboard-154-cursor": cssValue(busy || !counterAmounts[c._id] || Number(counterAmounts[c._id]) <= 0 ? 'not-allowed' : 'pointer', "cursor"), "--ui-techniciandashboard-154-opacity": cssValue(busy || !counterAmounts[c._id] || Number(counterAmounts[c._id]) <= 0 ? 0.7 : 1, "opacity") }}
                        >
                          {busy ? '…' : 'Send'}
                        </button>
                        <button className="ui-techniciandashboard-155"
                          onClick={() => setCounterOpen((p) => ({ ...p, [c._id]: false }))}

                        >
                          Cancel
                        </button>
                      </div>
                      <input className="ui-techniciandashboard-156"
                        type="text"
                        placeholder="Optional note…"
                        value={counterNotes[c._id] || ''}
                        onChange={(e) => setCounterNotes((p) => ({ ...p, [c._id]: e.target.value }))}

                      />
                    </div>
                  )}
                </div>
              )}

              {/* ── Waiting for admin (you already re-countered) ── */}
              {adminTurn && c.technicianCounterAmount > 0 && (
                <div className="ui-techniciandashboard-157" >
                  ⏳ Your counter-offer of ${Number(c.technicianCounterAmount).toLocaleString()} is with admin.
                  Waiting for their response…
                </div>
              )}

              {/* ── Admin note on resolved charges ── */}
              {['accepted', 'rejected'].includes(c.status) && c.adminNote && (
                <div className="ui-techniciandashboard-158" >
                  Admin note: {c.adminNote}
                </div>
              )}

              {/* ── Negotiation history (collapsible) ── */}
              <TechNegotiationHistory history={c.counterHistory} />

            </div>
          );
        })
      )}

      {/* ── Invoice section ── */}
      {hasInvoice && (
        <div className="ui-techniciandashboard-159" >
          <div className="ui-techniciandashboard-160" >
            <div className="ui-techniciandashboard-161" >🧾 {invoice.invoiceNumber}</div>
            <span className="ui-techniciandashboard-162" style={{ "--ui-techniciandashboard-162-background": cssValue(invoice.status === 'paid' ? "var(--ui-color-97)" : invoice.status === 'finalised' ? "var(--ui-color-95)" : "var(--ui-color-286)", "background"), "--ui-techniciandashboard-162-color": cssValue(invoice.status === 'paid' ? "var(--ui-color-90)" : invoice.status === 'finalised' ? "var(--ui-color-96)" : "var(--ui-color-84)", "color") }}>
              {invoice.status === 'paid' ? '💰 Paid' : invoice.status === 'finalised' ? '✓ Finalised' : 'Draft'}
            </span>
          </div>
          <div className="ui-techniciandashboard-163" >
            <table className="ui-techniciandashboard-164" >
              <thead>
                <tr className="ui-techniciandashboard-165" >
                  <th className="ui-techniciandashboard-166" >Item</th>
                  <th className="ui-techniciandashboard-167" >Amount</th>
                </tr>
              </thead>
              <tbody>
                <tr className="ui-techniciandashboard-168" >
                  <td className="ui-techniciandashboard-169" >{invoice.fixedJobLabel || 'Fixed Job Charge'}</td>
                  <td className="ui-techniciandashboard-170" >
                    ${Number(invoice.fixedJobCharge).toLocaleString()}
                  </td>
                </tr>
                {(invoice.additionalCharges || []).map((ch, i) => (
                  <tr className="ui-techniciandashboard-171" key={i} >
                    <td className="ui-techniciandashboard-172" >
                      <div className="ui-techniciandashboard-173" >{ch.label}</div>
                      {ch.description && <div className="ui-techniciandashboard-174" >{ch.description}</div>}
                    </td>
                    <td className="ui-techniciandashboard-175" >
                      ${Number(ch.agreedAmount).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="ui-techniciandashboard-176" >
              <div className="ui-techniciandashboard-177" >
                <span>Fixed Charge</span>
                <span>₹{Number(invoice.fixedJobCharge).toLocaleString()}</span>
              </div>
              {invoice.subtotalAdditional > 0 && (
                <div className="ui-techniciandashboard-178" >
                  <span>Additional Charges</span>
                  <span>₹{Number(invoice.subtotalAdditional).toLocaleString()}</span>
                </div>
              )}
              <div className="ui-techniciandashboard-179" >
                <span>Total</span>
                <span className="ui-techniciandashboard-180" >₹{Number(invoice.totalAmount).toLocaleString()}</span>
              </div>
            </div>
            {invoice.status === 'paid' && invoice.paidAt && (
              <div className="ui-techniciandashboard-181" >
                ✓ Paid on {fmtDT(invoice.paidAt)} — Check your wallet
              </div>
            )}
            {invoice.status === 'finalised' && (
              <div className="ui-techniciandashboard-182" >
                ⏳ Invoice finalised — Waiting for admin to process payment
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

// ─── Task completion evidence ──────────────────────────────────────────────────
const TaskCompletionModal = ({ task, onClose, onSubmit, saving }) => {
  const [note, setNote] = useState('');
  const [image, setImage] = useState(null);
  const canvasRef = useRef(null);
  const drawingRef = useRef(false);
  const signedRef = useRef(false);

  const point = (event) => {
    const canvas = canvasRef.current;
    const rect = canvas.getBoundingClientRect();
    const source = event.touches?.[0] || event;
    return { x: (source.clientX - rect.left) * (canvas.width / rect.width), y: (source.clientY - rect.top) * (canvas.height / rect.height) };
  };
  const start = (event) => { event.preventDefault(); const ctx = canvasRef.current.getContext('2d'); const p = point(event); ctx.beginPath(); ctx.moveTo(p.x, p.y); drawingRef.current = true; signedRef.current = true; };
  const draw = (event) => { if (!drawingRef.current) return; event.preventDefault(); const ctx = canvasRef.current.getContext('2d'); const p = point(event); ctx.lineTo(p.x, p.y); ctx.stroke(); };
  const stop = () => { drawingRef.current = false; };
  const clearSignature = () => { const canvas = canvasRef.current; canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height); signedRef.current = false; };
  const submit = () => {
    if (task.requiresNote && !note.trim()) return alert('Please write the required completion note.');
    if (task.requiresImage && !image) return alert('Please upload the required completion image.');
    if (task.requiresSignature && !signedRef.current) return alert('Please capture the required signature.');
    if (task.requiresSignature) canvasRef.current.toBlob((blob) => onSubmit({ note: note.trim(), image, signature: new File([blob], 'signature.png', { type: 'image/png' }) }), 'image/png');
    else onSubmit({ note: note.trim(), image, signature: null });
  };
  return <div className="ui-techniciandashboard-183"  onClick={onClose}>
    <div className="ui-techniciandashboard-184"  onClick={(e) => e.stopPropagation()}>
      <div className="ui-techniciandashboard-185" ><h5 className="ui-techniciandashboard-186" >Complete task</h5><button className="ui-techniciandashboard-187" onClick={onClose} >×</button></div>
      <p className="ui-techniciandashboard-188" >{task.title}</p>
      {task.requirementReason && <div className="ui-techniciandashboard-189" ><strong className="ui-techniciandashboard-190" >Why this is required:</strong> {task.requirementReason}</div>}
      {task.requiresNote && <><label className="ui-techniciandashboard-191" >Completion note <span className="ui-techniciandashboard-192" >*</span></label><textarea className="ui-techniciandashboard-193" value={note} onChange={(e) => setNote(e.target.value)} rows={3} placeholder="Describe the completed work…"  /></>}
      {task.requiresImage && <><label className="ui-techniciandashboard-194" >Completion image <span className="ui-techniciandashboard-195" >*</span></label><input className="ui-techniciandashboard-196" type="file" accept="image/*" capture="environment" onChange={(e) => setImage(e.target.files?.[0] || null)}  />{image && <div className="ui-techniciandashboard-197" >✓ {image.name}</div>}</>}
      {task.requiresSignature && <><div className="ui-techniciandashboard-198" ><label className="ui-techniciandashboard-199" >Customer signature <span className="ui-techniciandashboard-200" >*</span></label><button className="ui-techniciandashboard-201" type="button" onClick={clearSignature} >Clear</button></div><canvas className="ui-techniciandashboard-202" ref={canvasRef} width="820" height="260" onPointerDown={start} onPointerMove={draw} onPointerUp={stop} onPointerLeave={stop}  /></>}
      <div className="ui-techniciandashboard-203" ><button className="ui-techniciandashboard-204" onClick={onClose} >Cancel</button><button className="ui-techniciandashboard-205" onClick={submit} disabled={saving} style={{ "--ui-techniciandashboard-205-background": cssValue(saving ? "var(--ui-color-29)" : "var(--ui-color-83)", "background"), "--ui-techniciandashboard-205-cursor": cssValue(saving ? 'not-allowed' : 'pointer', "cursor"), "--ui-techniciandashboard-205-opacity": cssValue(saving ? 0.7 : 1, "opacity") }}>{saving ? 'Saving…' : 'Complete task'}</button></div>
    </div>
  </div>;
};


export { formatPay, formatDuration, fmtDT, reqStatusBadge, RequestJobModal, SubmitChargesModal, JobDetailModal, CounterOfferBubble, AcceptRejectBubble, ChargesInvoicePanel, TaskCompletionModal };
