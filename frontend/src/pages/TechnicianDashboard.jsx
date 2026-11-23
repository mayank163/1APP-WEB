import { cssValue } from '../utils/cssValue';
import '../styles/TechnicianDashboard.css';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import API from '../services/api';
import WithdrawModal from '../components/TechnicianWithdrawModal';
import { toast } from 'react-toastify';
import { useSocket } from '../context/SocketContext';

import { formatPay, formatDuration, fmtDT, reqStatusBadge, RequestJobModal, SubmitChargesModal, JobDetailModal, CounterOfferBubble, AcceptRejectBubble, ChargesInvoicePanel, TaskCompletionModal } from '../components/technician/DashboardPanels';

// ─── Main Component ────────────────────────────────────────────────────────────
const TechnicianDashboard = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const withdrawalId = searchParams.get('withdrawalId');
  const [jobs, setJobs] = useState([]);
  const [myJobs, setMyJobs] = useState([]);
  const [requests, setRequests] = useState([]);
  const [respondingInvitation, setRespondingInvitation] = useState(null);
  const [respondingCounter, setRespondingCounter] = useState(null);
  const [fixedCounterAmounts, setFixedCounterAmounts] = useState({});
  const [withdrawals, setWithdrawals] = useState([]);
  const [metrics, setMetrics] = useState(null);

  const [summary, setSummary] = useState({
    totalJobsDone: 0, totalEarnings: 0, totalWithdrawn: 0, availableBalance: 0,
  });

  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [completionTask, setCompletionTask] = useState(null);
  const [completingTask, setCompletingTask] = useState(false);
  const [activeTab, setActiveTab] = useState('open');

  // modals / panels
  const [requestModal, setRequestModal] = useState(null);       // job object
  const [openChat, setOpenChat] = useState(null);               // requestId
  const [openChargesPanel, setOpenChargesPanel] = useState(null); // requestId
  const [submitChargesModal, setSubmitChargesModal] = useState(null); // requestId
  const [jobDetailModal, setJobDetailModal] = useState(null);   // jobId
  const [withdrawModal, setWithdrawModal] = useState(false);

  const [msgText, setMsgText] = useState({});
  const [sendingMsg, setSendingMsg] = useState(false);
  const [loadingChat, setLoadingChat] = useState(null);
  const [reuploadingDoc, setReuploadingDoc] = useState(null);

  // profile image
  const [profileImagePreview, setProfileImagePreview] = useState(null);
  const [uploadingImage, setUploadingImage] = useState(false);

  const imageInputRef = useRef(null);
  const chatEndRef = useRef(null);

  // socket
  const { socket } = useSocket();
  const openChatReqIdRef = useRef(null);
  const openChargesPanelRef = useRef(null);
  const [chargesRefreshKey, setChargesRefreshKey] = useState(0);

  // ── Load all data ────────────────────────────────────────────────────────────
  const loadData = useCallback(async () => {
    try {
      const [dashRes, jobsRes, profileRes, withdrawalsRes, metricsRes, requestsRes] = await Promise.all([
        API.get('/technician/dashboard'),
        API.get('/technician/jobs'),
        API.get('/technician-auth/me'),
        API.get('/technician/withdrawals', { params: withdrawalId ? { withdrawalId } : {} }),
        API.get('/technician/metrics'),
        API.get('/technician/requests'),      // GET /technician/requests — authoritative request list
      ]);

      if (dashRes.data.success) {
        const tech = dashRes.data.data.technician;
        setSummary({
          rating: tech.rating ?? null,
          ratingCount: tech.ratingCount || 0,
          totalJobsDone: tech.totalJobsDone || 0,
          totalEarnings: tech.totalEarnings || 0,
          totalWithdrawn: tech.totalWithdrawn || 0,
          availableBalance: tech.availableBalance || 0,
          reservedBalance: (dashRes.data.data.withdrawals || []).filter(w => ['pending', 'approved', 'processing', 'sent'].includes(w.status)).reduce((n,w) => n + Number(w.amount),0),
        });
      }

      // Use /technician/requests as the source of truth for requests state
      if (requestsRes.data.success) {
        const reqs = requestsRes.data.data.requests || [];
        setRequests(reqs);
        setMyJobs(reqs.filter((r) => r.status === 'accepted' && r.job).map((r) => r.job));
      } else if (dashRes.data.success) {
        // Fallback to dashboard requests if dedicated endpoint fails
        const reqs = dashRes.data.data.requests || [];
        setRequests(reqs);
        setMyJobs(reqs.filter((r) => r.status === 'accepted' && r.job).map((r) => r.job));
      }

      if (jobsRes.data.success) {
        setJobs(jobsRes.data.data.jobs || []);
      }

      if (profileRes.data.success) {
        const u = profileRes.data.data.user;
        setProfile(u);
        const img = u.profileImage?.url || u.technicianProfile?.photoUrl || '';
        if (img) setProfileImagePreview(img);
      }

      if (withdrawalsRes.data.success) {
        setWithdrawals(withdrawalsRes.data.data.withdrawals || []);
      }

      if (metricsRes.data.success) {
        setMetrics(metricsRes.data.data.metrics);
      }
    } catch (err) {
      console.error('loadData error:', err);
    } finally {
      setLoading(false);
    }
  }, [withdrawalId]);

  // ── Use GET /technician/myjobs to independently refresh assigned jobs ─────────
  const refreshMyJobs = useCallback(async () => {
    try {
      const { data } = await API.get('/technician/jobs?filter=active');
      if (data.success) setMyJobs(data.data.jobs || []);
    } catch (err) {
      console.error('refreshMyJobs error:', err);
    }
  }, []);

  // ── Use GET /technician/requests to independently refresh requests ─────────────
  const respondToInvitation = async (requestId, action) => {
    setRespondingInvitation(requestId);
    try {
      const { data } = await API.patch(`/technician/job-invitations/${requestId}/respond`, { action });
      toast.success(data.message); await loadData();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not respond to the invitation.');
      await loadData();
    } finally { setRespondingInvitation(null); }
  };

  const respondToFixedCounter = async (requestId, action) => {
    setRespondingCounter(requestId);
    try {
      const counterOffer = fixedCounterAmounts[requestId];
      if (action === 'counter' && (!counterOffer || Number(counterOffer) <= 0)) return alert('Enter a valid counter-offer amount.');
      await API.patch(`/technician/requests/${requestId}/respond`, { action, ...(action === 'counter' ? { counterOffer: Number(counterOffer) } : {}) });
      await loadData();
      setFixedCounterAmounts(p => ({ ...p, [requestId]: '' }));
    } catch (err) { alert(err.response?.data?.message || 'Unable to respond to counter-offer.'); }
    finally { setRespondingCounter(null); }
  };

  const refreshRequests = useCallback(async () => {
    try {
      const { data } = await API.get('/technician/requests');
      if (data.success) {
        const reqs = data.data.requests || [];
        setRequests(reqs);
        // keep myJobs in sync with accepted requests
        setMyJobs(reqs.filter((r) => r.status === 'accepted' && r.job).map((r) => r.job));
      }
    } catch (err) {
      console.error('refreshRequests error:', err);
    }
  }, []);

  useEffect(() => { loadData(); }, [loadData]);

  useEffect(() => {
    if (withdrawalId) setActiveTab('withdrawals');
  }, [withdrawalId]);

  useEffect(() => {
    const jobId = searchParams.get('jobId');
    if (jobId) setJobDetailModal(jobId);
  }, [searchParams]);

  useEffect(() => {
    if (openChat) chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [openChat, requests]);

  // ── Socket listeners ────────────────────────────────────────────────────────
  useEffect(() => {
    if (!socket) return;

    const onJobNew = ({ job }) => {
      if (job.status === 'open') {
        setJobs((prev) => {
          const exists = prev.some((j) => j._id === job._id);
          return exists ? prev : [job, ...prev];
        });
      }
    };

    const onRequestMessage = ({ requestId, message }) => {
      setRequests((prev) =>
        prev.map((r) => r._id === requestId
          ? { ...r, conversation: [...(r.conversation || []), message] }
          : r)
      );
    };

    const onRequestStatus = ({ requestId, status, counterOffer, counterOfferFrom }) => {
      setRequests((prev) =>
        prev.map((r) => r._id === requestId ? { ...r, status, counterOffer, counterOfferFrom } : r)
      );
      if (status === 'accepted') refreshRequests();
    };

    const onRequestUpdated = ({ request }) => {
      setRequests((prev) =>
        prev.map((r) => r._id === request._id ? { ...r, ...request } : r)
      );
      if (request.status === 'accepted') refreshRequests();
    };
    const onRequestAssigned = ({ request }) => {
      if (!request) return;
      setRequests((prev) => prev.map((r) => r._id === request._id ? { ...r, ...request } : r));
      refreshRequests();
    };

    const onChargeReviewed = ({ requestId, requestChargesStatus }) => {
      setRequests((prev) =>
        prev.map((r) => r._id === requestId
          ? { ...r, chargesStatus: requestChargesStatus || r.chargesStatus }
          : r)
      );
      if (openChargesPanelRef.current === requestId) {
        setChargesRefreshKey((prev) => prev + 1);
      }
    };

    const onInvoiceGenerated = ({ requestId }) => {
      setRequests((prev) =>
        prev.map((r) => r._id === requestId ? { ...r, chargesStatus: 'invoiced' } : r)
      );
    };

    const onInvoicePaid = () => { loadData(); };

    const onVerificationUpdated = ({ status }) => {
      setProfile((prev) => {
        if (!prev) return prev;
        return { ...prev, technicianProfile: { ...(prev.technicianProfile || {}), verificationStatus: status } };
      });
    };

    socket.on('job:invitation', refreshRequests);
    socket.on('job:availability', loadData);
    socket.on('job:updated', loadData);
    socket.on('job:new', onJobNew);
    socket.on('request:message', onRequestMessage);
    socket.on('request:status', onRequestStatus);
    socket.on('request:updated', onRequestUpdated);
    socket.on('request:assigned', onRequestAssigned);
    socket.on('charge:reviewed', onChargeReviewed);
    socket.on('invoice:generated', onInvoiceGenerated);
    socket.on('invoice:paid', onInvoicePaid);
    socket.on('technician:verificationUpdated', onVerificationUpdated);

    return () => {
      socket.off('job:invitation', refreshRequests);
      socket.off('job:availability', loadData);
      socket.off('job:updated', loadData);
      socket.off('job:new', onJobNew);
      socket.off('request:message', onRequestMessage);
      socket.off('request:status', onRequestStatus);
      socket.off('request:updated', onRequestUpdated);
      socket.off('request:assigned', onRequestAssigned);
      socket.off('charge:reviewed', onChargeReviewed);
      socket.off('invoice:generated', onInvoiceGenerated);
      socket.off('invoice:paid', onInvoicePaid);
      socket.off('technician:verificationUpdated', onVerificationUpdated);
    };
  }, [socket, loadData, refreshRequests]);

  // ── Join technician's own room ───────────────────────────────────────────────
  useEffect(() => {
    if (!socket || !profile?._id) return;
    socket.emit('technician:join', profile._id);
    return () => socket.emit('technician:leave', profile._id);
  }, [socket, profile?._id]);

  // ── Live GPS location — emit every 5s for active assigned jobs ───────────────
  useEffect(() => {
    if (!socket || myJobs.length === 0) return;
    const activeJobs = myJobs.filter((j) => !j.jobCompletedAt);
    if (activeJobs.length === 0) return;
    const emit = () => {
      if (!navigator.geolocation) return;
      navigator.geolocation.getCurrentPosition(
        ({ coords }) => {
          activeJobs.forEach((job) => {
            socket.emit('technician:location', {
              jobId:        job._id,
              technicianId: profile?._id,
              lat:          coords.latitude,
              lng:          coords.longitude,
            });
          });
        },
        (err) => console.warn('[GPS]', err.message),
        { enableHighAccuracy: true, timeout: 8000 }
      );
    };
    emit();
    const interval = setInterval(emit, 5000);
    return () => clearInterval(interval);
  }, [socket, myJobs, profile?._id]);

  // ── profile image ────────────────────────────────────────────────────────────
  const handleImageChange = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onloadend = () => setProfileImagePreview(reader.result);
    reader.readAsDataURL(file);
  };

  const handleUploadImage = async () => {
    const file = imageInputRef.current?.files?.[0];
    if (!file) return alert('Select an image first');
    setUploadingImage(true);
    try {
      const fd = new FormData();
      fd.append('profileImage', file);
      const { data } = await API.post('/technician-auth/upload-profile-image', fd,
        { headers: { 'Content-Type': 'multipart/form-data' } });
      if (data.success) {
        alert('Profile image updated!');
        setProfileImagePreview(data.data.profileImageUrl);
      } else {
        alert(data.message || 'Upload failed');
      }
    } catch { alert('Upload failed'); }
    finally { setUploadingImage(false); }
  };

  // ── job actions ──────────────────────────────────────────────────────────────
  // ── Get current GPS position (returns { lat, lng } or null) ─────────────────
  const getCurrentCoords = () =>
    new Promise((resolve) => {
      if (!navigator.geolocation) return resolve(null);
      navigator.geolocation.getCurrentPosition(
        ({ coords }) => resolve({ lat: coords.latitude, lng: coords.longitude }),
        ()           => resolve(null),
        { enableHighAccuracy: true, timeout: 8000 },
      );
    });

  // ── complete a task ────────────────────────────────────────────────────────
  const completeTask = async (jobId, taskIndex, evidence = {}) => {
    try {
      const coords = await getCurrentCoords();
      const body = new FormData();
      if (coords) { body.append('lat', coords.lat); body.append('lng', coords.lng); }
      if (evidence.note) body.append('completionNote', evidence.note);
      if (evidence.image) body.append('completionImage', evidence.image);
      if (evidence.signature) body.append('signature', evidence.signature);
      setCompletingTask(true);
      const { data } = await API.patch(`/technician/jobs/${jobId}/tasks/${taskIndex}/complete`, body, { headers: { 'Content-Type': 'multipart/form-data' } });
      if (data.success) {
        setMyJobs((prev) => prev.map((j) => {
          if (j._id !== jobId) return j;
          const tasks = [...(j.tasks || [])];
          tasks[taskIndex] = data.data.task;
          return { ...j, tasks };
        }));
        setCompletionTask(null);
      } else {
        alert(data.message || 'Failed');
      }
    } catch (err) {
      alert(err.response?.data?.message || 'Failed to complete task');
    } finally { setCompletingTask(false); }
  };

  const markReached = async (jobId) => {
    try {
      const coords = await getCurrentCoords();
      const body   = coords ? { lat: coords.lat, lng: coords.lng } : {};
      const { data } = await API.patch(`/technician/jobs/${jobId}/reached`, body);
      alert(data.message || (data.success ? 'Reached recorded!' : 'Failed'));
      if (data.success) refreshMyJobs();
    } catch (err) { alert(err.response?.data?.message || 'Failed to mark reached'); }
  };

  const markCompleted = async (jobId) => {
    if (!window.confirm('Mark this job as completed? Admin will be notified.')) return;
    try {
      const coords = await getCurrentCoords();
      const body   = coords ? { lat: coords.lat, lng: coords.lng } : {};
      const { data } = await API.patch(`/technician/jobs/${jobId}/complete`, body);
      alert(data.message || (data.success ? 'Job completion recorded!' : 'Failed'));
      if (data.success) refreshMyJobs();
    } catch (err) { alert(err.response?.data?.message || 'Failed to mark completed'); }
  };

  // ── cancel request ───────────────────────────────────────────────────────────
  const cancelRequest = async (requestId) => {
    if (!window.confirm('Cancel this job request?')) return;
    try {
      const { data } = await API.patch(`/technician/job-requests/${requestId}/cancel`);
      if (data.success) {
        alert(data.message || 'Request cancelled');
        if (openChat === requestId) {
          socket?.emit('request:leave', requestId);
          openChatReqIdRef.current = null;
          setOpenChat(null);
        }
        if (openChargesPanel === requestId) {
          socket?.emit('request:leave', requestId);
          openChargesPanelRef.current = null;
          setOpenChargesPanel(null);
        }
        await loadData();
      } else {
        alert(data.message || 'Failed to cancel request');
      }
    } catch (err) {
      alert(err.response?.data?.message || 'Failed to cancel request');
    }
  };

  // ── chat ─────────────────────────────────────────────────────────────────────
  const openChatFor = async (requestId) => {
    if (openChatReqIdRef.current && openChatReqIdRef.current !== requestId) {
      socket?.emit('request:leave', openChatReqIdRef.current);
      openChatReqIdRef.current = null;
    }

    if (openChat === requestId) {
      socket?.emit('request:leave', requestId);
      openChatReqIdRef.current = null;
      setOpenChat(null);
      return;
    }

    if (openChargesPanelRef.current && openChargesPanelRef.current !== requestId) {
      socket?.emit('request:leave', openChargesPanelRef.current);
    }
    setOpenChargesPanel(null);
    openChargesPanelRef.current = null;
    setOpenChat(requestId);
    setLoadingChat(requestId);

    try {
      const { data } = await API.get(`/technician/requests/${requestId}/conversation`);
      if (data.success) {
        setRequests((prev) =>
          prev.map((r) => r._id === requestId ? {
            ...r,
            conversation: data.data.conversation || [],
            status: data.data.status ?? r.status,
            chargesStatus: data.data.chargesStatus ?? r.chargesStatus,
            finalJobAmount: data.data.finalJobAmount ?? r.finalJobAmount,
          } : r)
        );
      }
    } catch { /* use existing */ }
    finally {
      setLoadingChat(null);
      socket?.emit('request:join', requestId);
      openChatReqIdRef.current = requestId;
    }
  };

  const sendMessage = async (requestId) => {
    const message = (msgText[requestId] || '').trim();
    if (!message) return;
    setSendingMsg(true);
    try {
      const { data } = await API.post(`/technician/requests/${requestId}/message`, { message });
      if (data.success) {
        setMsgText((p) => ({ ...p, [requestId]: '' }));
        const entry = data.data?.entry || { sender: 'technician', message, createdAt: new Date().toISOString() };
        setRequests((prev) =>
          prev.map((r) => r._id === requestId
            ? { ...r, conversation: [...(r.conversation || []), entry] }
            : r)
        );
      } else { alert(data.message || 'Failed to send'); }
    } catch { alert('Failed to send message'); }
    finally { setSendingMsg(false); }
  };

  const toggleChargesPanel = (requestId) => {
    if (openChat) {
      if (openChatReqIdRef.current) {
        socket?.emit('request:leave', openChatReqIdRef.current);
        openChatReqIdRef.current = null;
      }
      setOpenChat(null);
    }
    setOpenChargesPanel((prev) => {
      const isClosing = prev === requestId;
      const next = isClosing ? null : requestId;
      openChargesPanelRef.current = next;
      if (!isClosing) socket?.emit('request:join', requestId);
      else socket?.emit('request:leave', requestId);
      return next;
    });
  };

  // ── document re-upload ───────────────────────────────────────────────────────
  const reuploadDocument = async (documentId, file) => {
    if (!file) return;
    setReuploadingDoc(documentId);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const { data } = await API.put(`/technician-auth/documents/${documentId}`, fd,
        { headers: { 'Content-Type': 'multipart/form-data' } });
      alert(data.message || (data.success ? 'Document re-uploaded!' : 'Upload failed'));
      if (data.success) loadData();
    } catch { alert('Re-upload failed'); }
    finally { setReuploadingDoc(null); }
  };

  if (loading) {
    return (
      <div className="ui-techniciandashboard-206" >Loading dashboard…</div>
    );
  }



  const withdrawalStatusColor = { pending: '#b45309', approved: '#16a34a', rejected: '#dc3545', completed: '#2563eb', sent: '#2563eb', paid: '#16a34a', failed: '#dc3545', cancelled: '#6c757d' };
  const withdrawalStatusBg = { pending: 'rgba(234,179,8,0.12)', approved: 'rgba(22,163,74,0.1)', rejected: 'rgba(220,53,69,0.1)', completed: 'rgba(37,99,235,0.1)' };

  return (
    <div className="ui-techniciandashboard-207" >
      <h2 className="ui-techniciandashboard-208" >Technician Dashboard</h2>

      {/* ── modals ── */}
      {completionTask && (
        <TaskCompletionModal
          task={completionTask.task}
          saving={completingTask}
          onClose={() => !completingTask && setCompletionTask(null)}
          onSubmit={(evidence) => completeTask(completionTask.jobId, completionTask.taskIndex, evidence)}
        />
      )}
      {requestModal && (
        <RequestJobModal
          job={requestModal}
          onClose={() => setRequestModal(null)}
          onSuccess={(msg) => { alert(msg); loadData(); }}
        />
      )}

      {submitChargesModal && (
        <SubmitChargesModal
          requestId={submitChargesModal}
          onClose={() => setSubmitChargesModal(null)}
          onSuccess={(msg) => { alert(msg); loadData(); setChargesRefreshKey((k) => k + 1); }}
        />
      )}

      {jobDetailModal && (
        <JobDetailModal
          jobId={jobDetailModal}
          onClose={() => setJobDetailModal(null)}
        />
      )}

      {withdrawModal && (
        <WithdrawModal
          availableBalance={summary.availableBalance}
          onClose={() => setWithdrawModal(false)}
          onSuccess={(msg) => { alert(msg); loadData(); }}
        />
      )}

      {/* ── Profile card ── */}
      <div className="ui-techniciandashboard-209" >
        <div className="ui-techniciandashboard-210" >
          {profileImagePreview ? (
            <img className="ui-techniciandashboard-211" src={profileImagePreview} alt="Profile"
               />
          ) : (
            <div className="ui-techniciandashboard-212" >
              {profile?.name?.charAt(0)?.toUpperCase() || 'T'}
            </div>
          )}
        </div>
        <div className="ui-techniciandashboard-213" >
          <div className="ui-techniciandashboard-214" >{profile?.name || 'Technician'}</div>
          <div className="ui-techniciandashboard-215" >{profile?.email || ''}</div>
          {profile?.technicianProfile?.verificationStatus && (
            <span className="ui-techniciandashboard-216" style={{ "--ui-techniciandashboard-216-background": cssValue(profile.technicianProfile.verificationStatus === 'approved' ? "var(--ui-color-104)" : profile.technicianProfile.verificationStatus === 'rejected' ? "var(--ui-color-88)" : "var(--ui-color-287)", "background"), "--ui-techniciandashboard-216-color": cssValue(profile.technicianProfile.verificationStatus === 'approved' ? "var(--ui-color-90)" : profile.technicianProfile.verificationStatus === 'rejected' ? "var(--ui-color-30)" : "var(--ui-color-94)", "color") }}>
              {profile.technicianProfile.verificationStatus === 'approved' ? '✓ Verified' :
               profile.technicianProfile.verificationStatus === 'rejected' ? '✗ Rejected' : '⏳ Pending Verification'}
            </span>
          )}
          <div className="ui-techniciandashboard-217" >
            <label className="ui-techniciandashboard-218" style={{ "--ui-techniciandashboard-218-background": cssValue(false ? "var(--ui-color-29)" : "var(--ui-color-85)", "background"), "--ui-techniciandashboard-218-opacity": cssValue(false ? 0.7 : 1, "opacity") }}>
              📷 {profileImagePreview ? 'Change Photo' : 'Upload Photo'}
              <input ref={imageInputRef} type="file" accept="image/*" hidden onChange={handleImageChange} />
            </label>
            {imageInputRef.current?.files?.[0] && (
              <button className="ui-techniciandashboard-219" style={{ "--ui-techniciandashboard-219-background": cssValue(uploadingImage ? "var(--ui-color-29)" : "var(--ui-color-90)", "background"), "--ui-techniciandashboard-219-cursor": cssValue(uploadingImage ? 'not-allowed' : 'pointer', "cursor"), "--ui-techniciandashboard-219-opacity": cssValue(uploadingImage ? 0.7 : 1, "opacity") }} onClick={handleUploadImage} disabled={uploadingImage}>
                {uploadingImage ? 'Uploading…' : '✓ Save Photo'}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* ── Stats row ── */}
      <div className="ui-techniciandashboard-220" >
        {[
          { label: 'Average Rating', value: summary.rating == null ? 'Not yet rated' : `${Number(summary.rating).toFixed(2)}/5 (${summary.ratingCount} ratings)`, color: '#A5732F' },
          { label: 'Total Jobs', value: summary.totalJobsDone, color: '#1a1208' },
          { label: 'Total Earned', value: `$${summary.totalEarnings.toLocaleString()}`, color: '#A5732F' },
          { label: 'Reserved', value: `$${Number(summary.reservedBalance || 0).toLocaleString()}`, color: '#b45309' },
          { label: 'Withdrawn', value: `$${summary.totalWithdrawn.toLocaleString()}`, color: '#dc3545' },
          { label: 'Available', value: `$${summary.availableBalance.toLocaleString()}`, color: '#16a34a' },
        ].map((s) => (
          <div className="ui-techniciandashboard-221" key={s.label} >
            <div className="ui-techniciandashboard-222" style={{ "--ui-techniciandashboard-222-color": cssValue(s.color, "color") }}>{s.value}</div>
            <div className="ui-techniciandashboard-223" >
              {s.label}
            </div>
          </div>
        ))}
      </div>

      {/* ── Metrics row (from /technician/metrics) ── */}
      {metrics && (
        <div className="ui-techniciandashboard-224" >
          {[
            { label: 'Accepted Jobs', value: metrics.acceptedCount, color: '#16a34a' },
            { label: 'Pending Requests', value: metrics.pendingCount, color: '#b45309' },
            { label: 'Acceptance Rate', value: metrics.acceptedCount + metrics.pendingCount > 0
                ? `${Math.round((metrics.acceptedCount / (metrics.acceptedCount + metrics.pendingCount)) * 100)}%`
                : '—', color: '#2563eb' },
          ].map((s) => (
            <div className="ui-techniciandashboard-225" key={s.label} >
              <div className="ui-techniciandashboard-226" style={{ "--ui-techniciandashboard-226-color": cssValue(s.color, "color") }}>{s.value}</div>
              <div className="ui-techniciandashboard-227" >
                {s.label}
              </div>
            </div>
          ))}
        </div>
      )}

      <button className="ui-techniciandashboard-228" style={{ "--ui-techniciandashboard-228-background": cssValue(false ? "var(--ui-color-29)" : "var(--ui-color-83)", "background"), "--ui-techniciandashboard-228-cursor": cssValue(false ? 'not-allowed' : 'pointer', "cursor"), "--ui-techniciandashboard-228-opacity": cssValue(false ? 0.7 : 1, "opacity") }} onClick={() => setWithdrawModal(true)}>
        💸 Withdraw
      </button>

      {/* ── Tabs ── */}
      <div className="ui-techniciandashboard-229" >
        {[
          { key: 'open',        label: `Open Jobs (${jobs.length})` },
          { key: 'my',          label: `My Jobs (${myJobs.length})` },
          { key: 'requests',    label: `My Requests (${requests.length})` },
          { key: 'withdrawals', label: `Withdrawals (${withdrawals.length})` },
          { key: 'documents',   label: 'My Documents' },
        ].map((t) => (
          <button className="ui-techniciandashboard-230" key={t.key} style={{ "--ui-techniciandashboard-230-background": cssValue(activeTab === t.key ? "var(--ui-color-83)" : "var(--ui-color-120)", "background"), "--ui-techniciandashboard-230-color": cssValue(activeTab === t.key ? "var(--ui-color-2)" : "var(--ui-color-84)", "color"), "--ui-techniciandashboard-230-border-bottom": cssValue(activeTab === t.key ? '3px solid #A5732F' : '3px solid transparent', "borderBottom") }} onClick={() => setActiveTab(t.key)}>
            {t.label}
          </button>
        ))}
      </div>

      {/* ════════════════════════════════ OPEN JOBS TAB ════════════════════════════════ */}
      {activeTab === 'open' && (
        <div>
          <h4 className="ui-techniciandashboard-231" >Available Jobs</h4>
          {jobs.length === 0 ? (
            <div className="ui-techniciandashboard-232" >No open jobs right now.</div>
          ) : (
            jobs.map((job) => {
              const myReq = requests.find(
                (r) => (r.job?._id || r.job) === job._id &&
                  ['pending', 'accepted', 'counter-offer'].includes(r.status)
              );
              return (
                <div className="ui-techniciandashboard-233" key={job._id} >
                  <div className="ui-techniciandashboard-234" >
                    <div>
                      <div className="ui-techniciandashboard-235" >{job.title}</div>
                      <div className="ui-techniciandashboard-236" >{job.category} · {job.location}</div>
                      {job.technicianRating?.score && <div className="ui-techniciandashboard-237" >★ Work order rating: {job.technicianRating.score}/5</div>}
                    </div>
                    <div className="ui-techniciandashboard-238" >
                      <div className="ui-techniciandashboard-239" >${job.budget}</div>
                      {job.estimatedTime && <div className="ui-techniciandashboard-240" >⏱ {job.estimatedTime}</div>}
                    </div>
                  </div>
                  <p className="ui-techniciandashboard-241" >{job.description}</p>
                  <div className="ui-techniciandashboard-242" >
                    {myReq ? (
                      <>
                        {reqStatusBadge(myReq.status)}
                        <span className="ui-techniciandashboard-243" >
                          {myReq.status === 'accepted' ? '— Job assigned to you'
                            : myReq.status === 'counter-offer' ? '— Awaiting admin review'
                            : '— Waiting for admin response'}
                        </span>

                      </>
                    ) : (
                      <button className="ui-techniciandashboard-244" style={{ "--ui-techniciandashboard-244-background": cssValue(false ? "var(--ui-color-29)" : "var(--ui-color-83)", "background"), "--ui-techniciandashboard-244-cursor": cssValue(false ? 'not-allowed' : 'pointer', "cursor"), "--ui-techniciandashboard-244-opacity": cssValue(false ? 0.7 : 1, "opacity") }} onClick={() => setRequestModal(job)}>Request Job</button>
                    )}
                    {/* View full details */}
                    <button className="ui-techniciandashboard-245"
                      onClick={() => setJobDetailModal(job._id)}
                      >
                      🔍 Details
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* ════════════════════════════════ MY JOBS TAB ════════════════════════════════ */}
      {activeTab === 'my' && (
        <div>
          <div className="ui-techniciandashboard-246" >
            <h4 className="ui-techniciandashboard-247" >My Assigned Jobs</h4>
            <button className="ui-techniciandashboard-248" onClick={refreshMyJobs} >🔄 Refresh</button>
          </div>
          {myJobs.length === 0 ? (
            <div className="ui-techniciandashboard-249" >No jobs assigned yet.</div>
          ) : (
            myJobs.map((job) => {
              const alreadyReached = !!job.reachedAt;
              const alreadyCompleted = !!job.jobCompletedAt;
              return (
                <div className="ui-techniciandashboard-250" key={job._id} >
                  <div className="ui-techniciandashboard-251" >
                    <div>
                      <div className="ui-techniciandashboard-252" >{job.title}</div>
                      <div className="ui-techniciandashboard-253" >{job.category} · {job.location}</div>
                      {job.technicianRating?.score && <div className="ui-techniciandashboard-254" >★ Work order rating: {job.technicianRating.score}/5</div>}
                    </div>
                    <span className="ui-techniciandashboard-255" style={{ "--ui-techniciandashboard-255-background": cssValue(job.status === 'inprogress' ? "var(--ui-color-288)" : job.status === 'completed' ? "var(--ui-color-97)" : "var(--ui-color-289)", "background"), "--ui-techniciandashboard-255-color": cssValue(job.status === 'inprogress' ? "var(--ui-color-96)" : job.status === 'completed' ? "var(--ui-color-90)" : "var(--ui-color-85)", "color") }}>{job.status}</span>
                  </div>

                  {job.estimatedTime && (
                    <div className="ui-techniciandashboard-256" >
                      ⏱ {job.estimatedTime}
                    </div>
                  )}

                  {(alreadyReached || alreadyCompleted) && (
                    <div className="ui-techniciandashboard-257" >
                      {alreadyReached && (
                        <>
                          <div><b className="ui-techniciandashboard-258" >📍 Reached:</b> {fmtDT(job.reachedAt)}</div>
                          {job.reachedStatus?.siteStatus && (
                            <div>
                              <b className="ui-techniciandashboard-259" style={{ "--ui-techniciandashboard-259-color": cssValue(job.reachedStatus.siteStatus === 'onsite' ? "var(--ui-color-90)" : "var(--ui-color-30)", "color") }}>
                                Site status:
                              </b>{' '}
                              {job.reachedStatus.siteStatus === 'onsite' ? 'Onsite' : 'Offsite'}
                            </div>
                          )}
                        </>
                      )}
                      {alreadyCompleted && (
                        <>
                          <div><b className="ui-techniciandashboard-260" >✅ Completed:</b> {fmtDT(job.jobCompletedAt)}</div>
                          {job.completedStatus?.siteStatus && (
                            <div>
                              <b className="ui-techniciandashboard-261" style={{ "--ui-techniciandashboard-261-color": cssValue(job.completedStatus.siteStatus === 'onsite' ? "var(--ui-color-90)" : "var(--ui-color-30)", "color") }}>
                                Completion site status:
                              </b>{' '}
                              {job.completedStatus.siteStatus === 'onsite' ? 'Onsite' : 'Offsite'}
                            </div>
                          )}
                        </>
                      )}
                      {job.jobDurationMinutes != null && (
                        <div><b className="ui-techniciandashboard-262" >⏱ Duration:</b> {formatDuration(job.jobDurationMinutes)}</div>
                      )}
                    </div>
                  )}

                  {/* ── Task Checklist ── */}
                  {job.tasks?.length > 0 && (() => {
                    const GROUPS = ['Prep', 'On Site', 'Post'];
                    const doneCount = job.tasks.filter((t) => t.isDone).length;
                    const pct = Math.round((doneCount / job.tasks.length) * 100);
                    return (
                      <div className="ui-techniciandashboard-263" >
                        {/* header + progress bar */}
                        <div className="ui-techniciandashboard-264" >
                          <div className="ui-techniciandashboard-265" >
                            <span className="ui-techniciandashboard-266" >
                              🗂 Tasks
                            </span>
                            <span className="ui-techniciandashboard-267" style={{ "--ui-techniciandashboard-267-color": cssValue(doneCount === job.tasks.length ? "var(--ui-color-90)" : "var(--ui-color-85)", "color") }}>
                              {doneCount}/{job.tasks.length} done
                            </span>
                          </div>
                          <div className="ui-techniciandashboard-268" >
                            <div className="ui-techniciandashboard-269" style={{ "--ui-techniciandashboard-269-width": cssValue(`${pct}%`, "width"), "--ui-techniciandashboard-269-background": cssValue(doneCount === job.tasks.length ? "var(--ui-color-90)" : "var(--ui-color-85)", "background") }} />
                          </div>
                        </div>

                        {/* grouped tasks */}
                        <div className="ui-techniciandashboard-270" >
                          {GROUPS.map((g) => {
                            const gTasks = job.tasks
                              .map((t, idx) => ({ ...t, _idx: idx }))
                              .filter((t) => t.group === g);
                            if (!gTasks.length) return null;
                            return (
                              <div key={g}>
                                <div className="ui-techniciandashboard-271" >
                                  {g}
                                </div>
                                {gTasks.map((t) => (
                                  <div className="ui-techniciandashboard-272" key={t._idx} style={{ "--ui-techniciandashboard-272-opacity": cssValue(t.isDone ? 0.75 : 1, "opacity") }}>
                                    {/* circle checkbox */}
                                    <button className="ui-techniciandashboard-273"
                                      disabled={t.isDone || alreadyCompleted}
                                      onClick={() => {
                                        if (t.requiresNote || t.requiresImage || t.requiresSignature) {
                                          setCompletionTask({ jobId: job._id, taskIndex: t._idx, task: t });
                                        } else {
                                          completeTask(job._id, t._idx);
                                        }
                                      }}
                                      style={{ "--ui-techniciandashboard-273-border": cssValue(t.isDone ? 'none' : '2px solid #d1d5db', "border"), "--ui-techniciandashboard-273-background": cssValue(t.isDone ? "var(--ui-color-90)" : "var(--ui-color-2)", "background"), "--ui-techniciandashboard-273-cursor": cssValue(t.isDone || alreadyCompleted ? 'default' : 'pointer', "cursor") }}
                                    >
                                      {t.isDone && (
                                        <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
                                          <path d="M2 6l3 3 5-5" stroke="#fff" strokeWidth="2"
                                            strokeLinecap="round" strokeLinejoin="round" />
                                        </svg>
                                      )}
                                    </button>

                                    {/* title */}
                                    <span className="ui-techniciandashboard-274" style={{ "--ui-techniciandashboard-274-color": cssValue(t.isDone ? "var(--ui-color-84)" : "var(--ui-color-83)", "color"), "--ui-techniciandashboard-274-text-decoration": cssValue(t.isDone ? 'line-through' : 'none', "textDecoration") }}>
                                      {t.title}
                                    </span>

                                    {/* completion meta */}
                                    {t.isDone && (
                                      <div className="ui-techniciandashboard-275" >
                                        {t.checkedAt && (
                                          <span className="ui-techniciandashboard-276" >
                                            {new Date(t.checkedAt).toLocaleTimeString('en-IN',
                                              { hour: '2-digit', minute: '2-digit' })}
                                          </span>
                                        )}
                                        {(t.distanceMiles != null || t.distanceMeters != null) && (
                                          <span className="ui-techniciandashboard-277" style={{ "--ui-techniciandashboard-277-color": cssValue((t.distanceMiles ?? t.distanceMeters / 1609.344) <= 0.124274 ? "var(--ui-color-90)" : (t.distanceMiles ?? t.distanceMeters / 1609.344) <= 0.621371 ? "var(--ui-color-94)" : "var(--ui-color-30)", "color") }}>
                                            📏 {(t.distanceMiles ?? t.distanceMeters / 1609.344).toFixed(2)} mi
                                          </span>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                ))}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })()}

                  <div className="ui-techniciandashboard-278" >
                    {!alreadyReached && job.status !== 'completed' && (
                      <button className="ui-techniciandashboard-279" style={{ "--ui-techniciandashboard-279-background": cssValue(false ? "var(--ui-color-29)" : "var(--ui-color-96)", "background"), "--ui-techniciandashboard-279-cursor": cssValue(false ? 'not-allowed' : 'pointer', "cursor"), "--ui-techniciandashboard-279-opacity": cssValue(false ? 0.7 : 1, "opacity") }} onClick={() => markReached(job._id)}>
                        📍 I Reached the Location
                      </button>
                    )}
                    {alreadyReached && !alreadyCompleted && job.status !== 'completed' && (
                      <button className="ui-techniciandashboard-280" style={{ "--ui-techniciandashboard-280-background": cssValue(false ? "var(--ui-color-29)" : "var(--ui-color-90)", "background"), "--ui-techniciandashboard-280-cursor": cssValue(false ? 'not-allowed' : 'pointer', "cursor"), "--ui-techniciandashboard-280-opacity": cssValue(false ? 0.7 : 1, "opacity") }} onClick={() => markCompleted(job._id)}>
                        ✅ Mark Job Completed
                      </button>
                    )}
                    {alreadyCompleted && (
                      <span className="ui-techniciandashboard-281" >
                        ✓ Waiting for admin to process payment
                      </span>
                    )}
                    {job.finalPrice > 0 && (
                      <span className="ui-techniciandashboard-282" >
                        💰 Final price: ${job.finalPrice}
                      </span>
                    )}
                    <button className="ui-techniciandashboard-283" onClick={() => setJobDetailModal(job._id)}
                      >
                      🔍 Details
                    </button>
                    {(job.coordinates?.lat && job.coordinates?.lng) ? (
                      <a className="ui-techniciandashboard-284"
                        href={`https://www.google.com/maps/dir/?api=1&destination=${job.coordinates.lat},${job.coordinates.lng}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ "--ui-techniciandashboard-284-background": cssValue(false ? "var(--ui-color-29)" : "var(--ui-color-90)", "background"), "--ui-techniciandashboard-284-cursor": cssValue(false ? 'not-allowed' : 'pointer', "cursor"), "--ui-techniciandashboard-284-opacity": cssValue(false ? 0.7 : 1, "opacity") }}
                      >
                        🗺️ Navigate
                      </a>
                    ) : job.location ? (
                      <a className="ui-techniciandashboard-285"
                        href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(job.location)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ "--ui-techniciandashboard-285-background": cssValue(false ? "var(--ui-color-29)" : "var(--ui-color-90)", "background"), "--ui-techniciandashboard-285-cursor": cssValue(false ? 'not-allowed' : 'pointer', "cursor"), "--ui-techniciandashboard-285-opacity": cssValue(false ? 0.7 : 1, "opacity") }}
                      >
                        🗺️ Navigate
                      </a>
                    ) : null}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* ════════════════════════════════ MY REQUESTS TAB ════════════════════════════════ */}
      {activeTab === 'requests' && (
        <div>
          <div className="ui-techniciandashboard-286" >
            <h4 className="ui-techniciandashboard-287" >My Job Requests</h4>
            <button className="ui-techniciandashboard-288" onClick={refreshRequests} >🔄 Refresh</button>
          </div>
          {requests.length === 0 ? (
            <div className="ui-techniciandashboard-289" >No requests yet.</div>
          ) : (
            requests.map((req) => {
              const isChat = openChat === req._id;
              const isCharges = openChargesPanel === req._id;
              const convo = req.conversation || [];
              const hasCharges = req.chargesStatus && req.chargesStatus !== 'none';
              const needsReply = req.chargesStatus === 'pending' || req.chargesStatus === 'reviewing';
              const isAdminCounter = req.status === 'counter-offer' && req.counterOfferFrom === 'admin';
              const waitingForAssignment = req.status === 'accepted' && req.adminApproved && req.chargesStatus && !['none', 'agreed', 'invoiced'].includes(req.chargesStatus) && !req.job?.assignedTechnician;

              return (
                <div className="ui-techniciandashboard-290" key={req._id} >
                  {/* header */}
                  <div className="ui-techniciandashboard-291" >
                    <div>
                      <div className="ui-techniciandashboard-292" >{req.job?.title || 'Job'}</div>
                      <div className="ui-techniciandashboard-293" >{req.job?.location || ''}</div>
                    </div>
                    <div className="ui-techniciandashboard-294" >
                      {reqStatusBadge(req.status)}
                      {waitingForAssignment && <span className="ui-techniciandashboard-295" >⏳ Approved — charges pending</span>}
                      {hasCharges && (
                        <span className="ui-techniciandashboard-296" style={{ "--ui-techniciandashboard-296-background": cssValue(req.chargesStatus === 'invoiced' ? "var(--ui-color-290)" : req.chargesStatus === 'agreed' ? "var(--ui-color-97)" : needsReply ? "var(--ui-color-93)" : "var(--ui-color-95)", "background"), "--ui-techniciandashboard-296-color": cssValue(req.chargesStatus === 'invoiced' ? "var(--ui-color-85)" : req.chargesStatus === 'agreed' ? "var(--ui-color-90)" : needsReply ? "var(--ui-color-94)" : "var(--ui-color-96)", "color") }}>
                          {req.chargesStatus === 'invoiced' ? '🧾 Invoiced'
                            : req.chargesStatus === 'agreed' ? '✓ Agreed'
                            : needsReply ? '⏳ Charges Pending'
                            : '↔ Reviewing'}
                        </span>
                      )}
                    </div>
                  </div>

                  {req.note && (
                    <p className="ui-techniciandashboard-297" >
                      "{req.note}"
                    </p>
                  )}

                  {/* Admin counter-offer banner */}
                  {/* Admin counter-offer banner */}
{isAdminCounter && req.counterOffer > 0 && (
  <div className="ui-techniciandashboard-298"

  >
    <div className="ui-techniciandashboard-299"

    >
      ↔ Admin counter-offer: $
      {Number(req.counterOffer).toLocaleString()}
    </div>

    <div className="ui-techniciandashboard-300"

    >
      Accept the offer or send a new fixed-price counter-offer.
    </div>

    <div className="ui-techniciandashboard-301" >
      <button className="ui-techniciandashboard-302" disabled={respondingCounter === req._id} onClick={() => respondToFixedCounter(req._id, 'accept')} style={{ "--ui-techniciandashboard-302-background": cssValue(false ? "var(--ui-color-29)" : "var(--ui-color-90)", "background"), "--ui-techniciandashboard-302-cursor": cssValue(false ? 'not-allowed' : 'pointer', "cursor"), "--ui-techniciandashboard-302-opacity": cssValue(false ? 0.7 : 1, "opacity") }}>✓ Accept ${Number(req.counterOffer).toLocaleString()}</button>
      <input className="ui-techniciandashboard-303" type="number" min="1" placeholder="New amount" value={fixedCounterAmounts[req._id] || ''} onChange={e => setFixedCounterAmounts(p => ({ ...p, [req._id]: e.target.value }))}  />
      <button className="ui-techniciandashboard-304" disabled={respondingCounter === req._id} onClick={() => respondToFixedCounter(req._id, 'counter')} style={{ "--ui-techniciandashboard-304-background": cssValue(false ? "var(--ui-color-29)" : "var(--ui-color-96)", "background"), "--ui-techniciandashboard-304-cursor": cssValue(false ? 'not-allowed' : 'pointer', "cursor"), "--ui-techniciandashboard-304-opacity": cssValue(false ? 0.7 : 1, "opacity") }}>↔ Re-counter</button>
      <button className="ui-techniciandashboard-305" disabled={respondingCounter === req._id} onClick={() => respondToFixedCounter(req._id, 'reject')} style={{ "--ui-techniciandashboard-305-background": cssValue(false ? "var(--ui-color-29)" : "var(--ui-color-30)", "background"), "--ui-techniciandashboard-305-cursor": cssValue(false ? 'not-allowed' : 'pointer', "cursor"), "--ui-techniciandashboard-305-opacity": cssValue(false ? 0.7 : 1, "opacity") }}>✕ Reject</button>
    </div>
  </div>
)}

                  {req.amountEarned > 0 && (
                    <div className="ui-techniciandashboard-306" >
                      💰 Earned: ${req.amountEarned}
                    </div>
                  )}

                  {req.initiatedBy === 'admin' && <div className="ui-techniciandashboard-307" >
                    <strong>Job invitation from admin</strong>
                    <p className="ui-techniciandashboard-308" >{req.adminMessage || 'You have been invited to this job.'}</p>
                    {req.offeredPay && <p className="ui-techniciandashboard-309" >Offered pay: {formatPay(req.offeredPay)}</p>}
                    <button className="ui-techniciandashboard-310"  onClick={() => setJobDetailModal(req.job?._id || req.job)}>View Job Details</button>
                    {req.status === 'pending' && <div className="ui-techniciandashboard-311" >
                      <button className="ui-techniciandashboard-312" style={{ "--ui-techniciandashboard-312-background": cssValue(false ? "var(--ui-color-29)" : "var(--ui-color-90)", "background"), "--ui-techniciandashboard-312-cursor": cssValue(false ? 'not-allowed' : 'pointer', "cursor"), "--ui-techniciandashboard-312-opacity": cssValue(false ? 0.7 : 1, "opacity") }} disabled={respondingInvitation !== null || req.job?.status !== 'open'} onClick={() => respondToInvitation(req._id, 'accept')}>{respondingInvitation === req._id ? 'Saving…' : 'Accept Job'}</button>
                      <button className="ui-techniciandashboard-313" style={{ "--ui-techniciandashboard-313-background": cssValue(false ? "var(--ui-color-29)" : "var(--ui-color-30)", "background"), "--ui-techniciandashboard-313-cursor": cssValue(false ? 'not-allowed' : 'pointer', "cursor"), "--ui-techniciandashboard-313-opacity": cssValue(false ? 0.7 : 1, "opacity") }} disabled={respondingInvitation !== null} onClick={() => respondToInvitation(req._id, 'reject')}>Reject Request</button>
                    </div>}
                    {req.status === 'pending' && req.job?.status !== 'open' && <p>This job is no longer open for acceptance.</p>}
                  </div>}
                  {/* action buttons */}
                  <div className="ui-techniciandashboard-314" >
                    <button className="ui-techniciandashboard-315" onClick={() => openChatFor(req._id)}
                      style={{ "--ui-techniciandashboard-315-background": cssValue(isChat ? "var(--ui-color-291)" : "var(--ui-color-83)", "background"), "--ui-techniciandashboard-315-color": cssValue(isChat ? "var(--ui-color-83)" : "var(--ui-color-2)", "color") }}>
                      💬 {isChat ? 'Close Chat' : `Chat${convo.length ? ` (${convo.length})` : ''}`}
                    </button>

                    {(hasCharges || req.status === 'accepted') && (
                      <button className="ui-techniciandashboard-316" onClick={() => toggleChargesPanel(req._id)}
                        style={{ "--ui-techniciandashboard-316-background": cssValue(isCharges ? "var(--ui-color-290)" : "var(--ui-color-292)", "background") }}>
                        🧾 {isCharges ? 'Close' : 'Charges & Invoice'}
                        {needsReply && <span className="ui-techniciandashboard-317" >●</span>}
                      </button>
                    )}

                    {/* Submit additional charges — available on accepted requests */}
                    {req.initiatedBy !== 'admin' && ['pending', 'counter-offer'].includes(req.status) && (
                      <button className="ui-techniciandashboard-318"
                        onClick={() => cancelRequest(req._id)}

                      >
                        ✕ Cancel Request
                      </button>
                    )}

                    {req.status === 'accepted' && (
                      <button className="ui-techniciandashboard-319" onClick={() => setSubmitChargesModal(req._id)}
                        >
                        + Submit Charges
                      </button>
                    )}
                    {waitingForAssignment && <span className="ui-techniciandashboard-320" >Admin approved your request. Assignment follows after charge negotiation.</span>}
                  </div>

                  {/* ── chat window ── */}
                  {isChat && (
                    <div className="ui-techniciandashboard-321" >
                      <div className="ui-techniciandashboard-322" >
                        {loadingChat === req._id ? (
                          <div className="ui-techniciandashboard-323" >Loading…</div>
                        ) : convo.length === 0 ? (
                          <div className="ui-techniciandashboard-324" >No messages yet.</div>
                        ) : (
                          convo.map((msg, i) => {
                            const isMe = msg.sender === 'technician';

                            // ── Counter-offer entry ──
                            if (msg.type === 'counter-offer' ||
                                (!msg.type && (msg.counterOffer > 0 || msg.counterAmount > 0))) {
                              return (
                                <div className="ui-techniciandashboard-325" key={i} style={{ "--ui-techniciandashboard-325-justify-content": cssValue(isMe ? 'flex-end' : 'flex-start', "justifyContent") }}>
                                  <CounterOfferBubble msg={msg} isMe={isMe} />
                                </div>
                              );
                            }

                            // ── Accept / Reject event ──
                            if (msg.type === 'accept' || msg.type === 'reject') {
                              return (
                                <div className="ui-techniciandashboard-326" key={i} style={{ "--ui-techniciandashboard-326-justify-content": cssValue(isMe ? 'flex-end' : 'flex-start', "justifyContent") }}>
                                  <AcceptRejectBubble msg={msg} isMe={isMe} />
                                </div>
                              );
                            }

                            // ── System event ──
                            if (msg.type === 'system' || msg.sender === 'system') {
                              return (
                                <div className="ui-techniciandashboard-327" key={i} >
                                  <div className="ui-techniciandashboard-328" >
                                    {msg.message}
                                  </div>
                                </div>
                              );
                            }

                            // ── Plain text message ──
                            return (
                              <div className="ui-techniciandashboard-329" key={i} style={{ "--ui-techniciandashboard-329-justify-content": cssValue(isMe ? 'flex-end' : 'flex-start', "justifyContent") }}>
                                <div className="ui-techniciandashboard-330" style={{ "--ui-techniciandashboard-330-border-radius": cssValue(isMe ? '12px 12px 2px 12px' : '12px 12px 12px 2px', "borderRadius"), "--ui-techniciandashboard-330-background": cssValue(isMe ? "var(--ui-color-83)" : "var(--ui-color-2)", "background"), "--ui-techniciandashboard-330-color": cssValue(isMe ? "var(--ui-color-2)" : "var(--ui-color-83)", "color"), "--ui-techniciandashboard-330-border": cssValue(isMe ? 'none' : '1px solid #e9e0d5', "border") }}>
                                  <div className="ui-techniciandashboard-331" style={{ "--ui-techniciandashboard-331-color": cssValue(isMe ? "var(--ui-color-278)" : "var(--ui-color-85)", "color") }}>
                                    {isMe ? 'You' : 'Admin'}
                                  </div>
                                  {msg.message}
                                  <div className="ui-techniciandashboard-332" style={{ "--ui-techniciandashboard-332-color": cssValue(isMe ? "var(--ui-color-293)" : "var(--ui-color-89)", "color") }}>
                                    {msg.createdAt ? new Date(msg.createdAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : ''}
                                  </div>
                                </div>
                              </div>
                            );
                          })
                        )}
                        <div ref={chatEndRef} />
                      </div>
                      <div className="ui-techniciandashboard-333" >
                        <input className="ui-techniciandashboard-334" type="text" placeholder="Type a message…"
                          value={msgText[req._id] || ''}
                          onChange={(e) => setMsgText((p) => ({ ...p, [req._id]: e.target.value }))}
                          onKeyDown={(e) => e.key === 'Enter' && !sendingMsg && sendMessage(req._id)}
                           />
                        <button className="ui-techniciandashboard-335" onClick={() => sendMessage(req._id)}
                          disabled={sendingMsg || !msgText[req._id]?.trim()}
                          style={{ "--ui-techniciandashboard-335-background": cssValue(sendingMsg || !msgText[req._id]?.trim() ? "var(--ui-color-29)" : "var(--ui-color-85)", "background"), "--ui-techniciandashboard-335-cursor": cssValue(sendingMsg || !msgText[req._id]?.trim() ? 'not-allowed' : 'pointer', "cursor"), "--ui-techniciandashboard-335-opacity": cssValue(sendingMsg || !msgText[req._id]?.trim() ? 0.7 : 1, "opacity") }}>
                          {sendingMsg ? '…' : 'Send'}
                        </button>
                      </div>
                    </div>
                  )}

                  {/* ── charges & invoice panel ── */}
                  {isCharges && (
                    <div className="ui-techniciandashboard-336" >
                      <ChargesInvoicePanel
                        requestId={req._id}
                        onUpdate={loadData}
                        refreshKey={chargesRefreshKey}
                      />
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* ════════════════════════════════ WITHDRAWALS TAB ════════════════════════════════ */}
      {activeTab === 'withdrawals' && (
        <div>
          <div className="ui-techniciandashboard-337" >
            <h4 className="ui-techniciandashboard-338" >Withdrawal History</h4>
            {withdrawalId && <button type="button" onClick={() => { const next = new URLSearchParams(searchParams); next.delete('withdrawalId'); setSearchParams(next); }}>View all withdrawals</button>}
            <button className="ui-techniciandashboard-339" style={{ "--ui-techniciandashboard-339-background": cssValue(false ? "var(--ui-color-29)" : "var(--ui-color-83)", "background"), "--ui-techniciandashboard-339-cursor": cssValue(false ? 'not-allowed' : 'pointer', "cursor"), "--ui-techniciandashboard-339-opacity": cssValue(false ? 0.7 : 1, "opacity") }} onClick={() => setWithdrawModal(true)}>💸 New Withdrawal</button>
          </div>

          {withdrawals.length === 0 ? (
            <div className="ui-techniciandashboard-340" >{withdrawalId ? 'Withdrawal request not found or unavailable.' : 'No withdrawals yet.'}</div>
          ) : (
            withdrawals.filter(w => !searchParams.get('withdrawalId') || w._id === searchParams.get('withdrawalId')).map((w) => (
              <div className="ui-techniciandashboard-341" key={w._id} >
                <div className="ui-techniciandashboard-342" >
                  <div>
                    <div className="ui-techniciandashboard-343" >
                      ${Number(w.amount).toLocaleString()}
                    </div>
                    <div className="ui-techniciandashboard-344" >
                      {w.method} · {fmtDT(w.createdAt)}
                      {w.bankSnapshot?.last4 && <div>{w.bankSnapshot.bankName} · Account ending {w.bankSnapshot.last4}</div>}
                      {['hyperwallet-mock','hyperwallet-sandbox'].includes(w.payout?.provider) && <div>Test payout — no real money sent</div>}
                      {w.transferReference && <div>Reference: {w.transferReference}</div>}
                      {(w.rejectionReason || w.failureReason) && <div>{w.rejectionReason || w.failureReason}</div>}
                    </div>
                    {w.details && (
                      <div className="ui-techniciandashboard-345" >
                        {w.details}
                      </div>
                    )}
                  </div>
                  <span className="ui-techniciandashboard-346" style={{ "--ui-techniciandashboard-346-background": cssValue(withdrawalStatusBg[w.status] || 'rgba(108,117,125,0.1)', "background"), "--ui-techniciandashboard-346-color": cssValue(withdrawalStatusColor[w.status] || '#6c757d', "color") }}>
                    {{ pending: 'Awaiting review', approved: 'Approved — awaiting transfer', processing: 'Processing bank payout', sent: 'Payment sent', paid: 'Paid', rejected: 'Rejected', cancelled: 'Cancelled', failed: 'Failed / returned', completed: 'Completed' }[w.status] || w.status}
                  </span>
                </div>
                {w.adminNote && (
                  <div className="ui-techniciandashboard-347" >
                    Admin: {w.adminNote}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* ════════════════════════════════ DOCUMENTS TAB ════════════════════════════════ */}
      {activeTab === 'documents' && (() => {
        const docs = profile?.technicianProfile?.documents || [];
        const statusColor = { approved: '#16a34a', rejected: '#dc3545', pending: '#b45309' };
        const statusBg    = { approved: 'rgba(22,163,74,0.1)', rejected: 'rgba(220,53,69,0.1)', pending: 'rgba(180,83,9,0.1)' };
        const statusIcon  = { approved: '✓', rejected: '✗', pending: '⏳' };
        return (
          <div>
            <h4 className="ui-techniciandashboard-348" >My Documents</h4>
            {docs.length === 0 ? (
              <div className="ui-techniciandashboard-349" >No documents uploaded yet.</div>
            ) : (
              docs.map((doc) => (
                <div className="ui-techniciandashboard-350" key={doc.documentId} >
                  <div className="ui-techniciandashboard-351" >
                    <div className="ui-techniciandashboard-352" >{doc.label || doc.documentId}</div>
                    <span className="ui-techniciandashboard-353" style={{ "--ui-techniciandashboard-353-background": cssValue(statusBg[doc.status] || 'rgba(108,117,125,0.1)', "background"), "--ui-techniciandashboard-353-color": cssValue(statusColor[doc.status] || '#6c757d', "color") }}>
                      {statusIcon[doc.status]} {doc.status}
                    </span>
                    {doc.status === 'rejected' && doc.rejectionReason && (
                      <div className="ui-techniciandashboard-354" >
                        <strong>Reason:</strong> {doc.rejectionReason}
                      </div>
                    )}
                  </div>
                  {doc.status === 'rejected' && (
                    <label className="ui-techniciandashboard-355" style={{ "--ui-techniciandashboard-355-background": cssValue(false ? "var(--ui-color-29)" : "var(--ui-color-85)", "background"), "--ui-techniciandashboard-355-opacity": cssValue(reuploadingDoc === doc.documentId ? 0.6 : 1, "opacity") }}>
                      {reuploadingDoc === doc.documentId ? 'Uploading…' : '↑ Re-upload'}
                      <input type="file" hidden disabled={reuploadingDoc === doc.documentId}
                        onChange={(e) => reuploadDocument(doc.documentId, e.target.files[0])} />
                    </label>
                  )}
                </div>
              ))
            )}
          </div>
        );
      })()}
    </div>
  );
};

export default TechnicianDashboard;
