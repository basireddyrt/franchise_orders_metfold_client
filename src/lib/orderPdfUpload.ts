import api from './axios';

// Delivers the two browser-generated order PDFs to the API.
//
// PDF generation itself is unchanged — jspdf still builds both documents in the
// browser (src/lib/{orderPdf,workOrderPdf}.ts and the checkout page's generatePdf).
// What changed is how the bytes reach the server.
//
// PREVIOUSLY: both PDFs were base64-encoded into a single JSON body:
//
//   POST /orders/:orderNumber/send-email { customerPdf: "<b64>", companyPdf: "<b64>" }
//
// That works against a normal Node server (limit: '10mb'). It breaks against an
// API Gateway + Lambda backend on a limit that cannot be configured away: a
// synchronous Lambda invocation payload is hard-capped at 6 MB. base64 inflates
// binary by ~33%, and these documents embed product images and flashing diagrams
// rasterised to PNG, so a realistic multi-line order exceeds the cap and the
// request is rejected at the gateway — before any server code runs.
//
// NOW: the API mints short-lived presigned S3 PUT URLs, the browser uploads each
// PDF straight to S3, and only the object keys are POSTed. The request body drops
// from megabytes to a few hundred bytes.
//
// The legacy inline path is retained and used automatically whenever the server
// reports that object storage isn't configured, so a self-hosted deployment
// without a bucket keeps working unchanged.

export interface OrderPdfPair {
  /** Confirmation with prices (customer copy). */
  customerBase64: string;
  /** Work order without prices (company copy, emailed as an attachment). */
  companyBase64: string;
}

interface UploadTarget {
  uploadUrl: string;
  key: string;
  expiresInSec: number;
}

interface UploadUrlResponse {
  enabled: boolean;
  contentType?: string;
  customer?: UploadTarget;
  company?: UploadTarget;
}

/** base64 -> Blob without an intermediate data: URL (which browsers cap in size). */
function base64ToPdfBlob(base64: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: 'application/pdf' });
}

/**
 * PUT one PDF to a presigned URL.
 *
 * Uses fetch rather than the shared axios instance on purpose: that instance
 * attaches Authorization headers and withCredentials, and any extra header not
 * covered by the presigned signature makes S3 reject the request as
 * SignatureDoesNotMatch. Content-Type must match exactly what was signed.
 */
async function putToS3(target: UploadTarget, blob: Blob, contentType: string): Promise<void> {
  const res = await fetch(target.uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': contentType },
    body: blob,
  });
  if (!res.ok) {
    throw new Error(`S3 upload failed (${res.status}): ${await res.text().catch(() => '')}`);
  }
}

/**
 * Upload both PDFs and trigger the confirmation email.
 *
 * Never throws — the order is already placed by the time this runs and the user
 * has been redirected, so a failure here must not surface as a failed order. The
 * outcome is returned for logging.
 */
export async function uploadOrderPdfsAndSendEmail(
  orderNumber: string,
  pdfs: OrderPdfPair
): Promise<{ ok: boolean; via: 'presigned-s3' | 'inline-base64' | 'none'; error?: string }> {
  try {
    let presign: UploadUrlResponse | null = null;
    try {
      const { data } = await api.post(`/orders/${orderNumber}/pdf-upload-urls`, {});
      presign = (data?.data ?? null) as UploadUrlResponse | null;
    } catch {
      // Older server without the endpoint (404), or it errored — fall back to the
      // inline path rather than losing the email.
      presign = null;
    }

    if (presign?.enabled && presign.customer && presign.company) {
      const contentType = presign.contentType || 'application/pdf';
      await Promise.all([
        putToS3(presign.customer, base64ToPdfBlob(pdfs.customerBase64), contentType),
        putToS3(presign.company, base64ToPdfBlob(pdfs.companyBase64), contentType),
      ]);

      await api.post(`/orders/${orderNumber}/send-email`, {
        customerPdfKey: presign.customer.key,
        companyPdfKey: presign.company.key,
      });
      return { ok: true, via: 'presigned-s3' };
    }

    // Legacy inline path — only viable when the API is not behind Lambda.
    await api.post(`/orders/${orderNumber}/send-email`, {
      customerPdf: pdfs.customerBase64,
      companyPdf: pdfs.companyBase64,
    });
    return { ok: true, via: 'inline-base64' };
  } catch (err: any) {
    const error = err?.response?.data?.message || err?.message || 'Unknown error';
    console.error(`[orderPdf] could not deliver PDFs for ${orderNumber}:`, error);
    return { ok: false, via: 'none', error };
  }
}
