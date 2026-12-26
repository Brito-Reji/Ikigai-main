import { getSignedUrl as cfSignedUrl } from "@aws-sdk/cloudfront-signer";
import { cloudfrontConfig } from "../config/cloudfront.js";
import fs from "fs";
import path from "path";
import { AppError } from "../errors/AppError.js";
import { HTTP_STATUS } from "./httpStatus.js";


let privateKey;

function getPrivateKey() {
    if (!cloudfrontConfig?.privateKeyPath || !cloudfrontConfig.domain || !cloudfrontConfig.keyPairId) {
        throw new AppError("CloudFront is not configured.", HTTP_STATUS.INTERNAL_SERVER_ERROR);
    }
    try {
        privateKey ??= fs.readFileSync(path.resolve(cloudfrontConfig.privateKeyPath.trim()), "utf8");
        return privateKey;
    } catch {
        throw new AppError("CloudFront signing key is unavailable.", HTTP_STATUS.INTERNAL_SERVER_ERROR);
    }
}

// Signed URL params for an HLS directory (wildcard policy)
export function generateHlsSignedParams(basePath, m3u8Key, expiresIn = 3600) {
    const privateKey = getPrivateKey();

    const wildcardUrl = `https://${cloudfrontConfig.domain}/${basePath}/*`;
    const expires = Math.floor(Date.now() / 1000) + expiresIn;

    // Custom policy allows wildcard — same signature works for .m3u8 AND all .ts chunks
    const policy = JSON.stringify({
        Statement: [{
            Resource: wildcardUrl,
            Condition: {
                DateLessThan: { "AWS:EpochTime": expires },
            },
        }],
    });

    // Generate signed URL for the .m3u8 file using the wildcard policy
    const signedUrl = cfSignedUrl({
        url: `https://${cloudfrontConfig.domain}/${m3u8Key}`,
        keyPairId: cloudfrontConfig.keyPairId,
        privateKey,
        policy,
    });

    // Extract the signing query params
    const parsed = new URL(signedUrl);

    return {
        url: signedUrl,
        signingParams: {
            Policy: parsed.searchParams.get("Policy"),
            Signature: parsed.searchParams.get("Signature"),
            "Key-Pair-Id": parsed.searchParams.get("Key-Pair-Id"),
        },
    };
}

