import type { PublicProfile, RelationshipView } from "@relay/contracts";
import Link from "next/link";
import { apiGet } from "../lib/api";
import type { Dictionary } from "../lib/i18n";
import { ActionButton } from "./forms";
import { Avatar } from "./posts";
import { Report } from "./report";

type T = { t: Dictionary };

/** The buttons that fit where two members stand with each other. */
export function ConnectionButtons({ t, handle, state }: T & { handle: string; state: RelationshipView["connection"] }) {
  const path = `/people/${handle}/connection`;
  if (state === "none") return <ActionButton t={t} label={t.connect} method="PUT" path={path} />;
  if (state === "pending_outgoing") return <ActionButton t={t} label={t.cancelRequest} method="DELETE" path={path} />;
  if (state === "connected") {
    return <ActionButton t={t} label={t.removeConnection} method="DELETE" path={path} question={t.confirmRemove} />;
  }
  return (
    <>
      <ActionButton t={t} label={t.accept} method="PUT" path={path} className="btn btn-primary" />
      <ActionButton t={t} label={t.decline} method="DELETE" path={path} />
    </>
  );
}

export async function PersonActions({ t, home, profile }: T & { home: string; profile: PublicProfile }) {
  const { handle, isFollowing } = profile;
  const stand = await apiGet<RelationshipView>(`/v1/people/${encodeURIComponent(handle)}/relationship`);
  if (!stand) return null;
  return (
    <div className="flex w-full flex-wrap items-center gap-2">
      <ActionButton
        t={t}
        label={isFollowing ? t.unfollow : t.follow}
        method={isFollowing ? "DELETE" : "PUT"}
        path={`/profiles/${handle}/follow`}
        className={`btn ${isFollowing ? "" : "btn-primary"}`}
      />
      <ConnectionButtons t={t} handle={handle} state={stand.connection} />
      <Link href={`${home}/messages/new?to=${encodeURIComponent(handle)}`} className="btn">
        {t.message}
      </Link>
      <details>
        <summary className="btn cursor-pointer">{t.more}</summary>
        <div className="mt-2 flex flex-wrap gap-2">
          <ActionButton
            t={t}
            label={stand.isMuted ? t.unmute : t.mute}
            method={stand.isMuted ? "DELETE" : "PUT"}
            path={`/people/${handle}/mute`}
          />
          <ActionButton
            t={t}
            label={t.block}
            method="PUT"
            path={`/people/${handle}/block`}
            question={t.confirmBlock}
            after={home}
            className="btn text-danger"
          />
        </div>
        <Report t={t} kind="profile" id={profile.userId} />
      </details>
    </div>
  );
}

export function Person({ home, name, handle }: { home: string; name: string; handle: string }) {
  return (
    <Link href={`${home}/in/${handle}`} className="flex min-w-0 items-center gap-3 font-semibold">
      <Avatar name={name} />
      <bdi className="min-w-0 break-words">{name}</bdi>
    </Link>
  );
}
