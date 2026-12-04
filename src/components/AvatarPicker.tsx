import { useState } from "preact/hooks";
import { AVATAR_DIRECTORY, avatarGroups } from "@/lib/avatars";
import "./AvatarPicker.css";

interface Props {
  selected: string;
  onSelect: (id: string) => void;
}

export default function AvatarPicker({ selected, onSelect }: Props) {
  const [activeKey, setActiveKey] = useState(() =>
    avatarGroups.find(group => group.avatars.some(avatar => avatar.id === selected))?.key ?? avatarGroups[0].key
  );
  const active = avatarGroups.find(group => group.key === activeKey)!;
  return (
    <fieldset class="profile-avatars">
      <legend>头像</legend>
      <div class="avatar-categories" role="group" aria-label="头像分类">
        {avatarGroups.map(group => (
          <button key={group.key} type="button" aria-pressed={group.key === activeKey} onClick={() => setActiveKey(group.key)}>
            {group.label}
          </button>
        ))}
      </div>
      <div class="avatar-choices" role="group" aria-label={`${active.label}头像`}>
        {active.avatars.map(avatar => (
          <button key={avatar.id} class="avatar-choice" type="button" aria-label={avatar.name} title={avatar.name}
            aria-pressed={avatar.id === selected} onClick={() => onSelect(avatar.id)}>
            <span aria-hidden="true" style={{
              backgroundImage: `url(${AVATAR_DIRECTORY}/sheet.webp)`,
              backgroundPosition: `${avatar.column * 100 / 3}% ${avatar.row * 20}%`,
            }} />
          </button>
        ))}
      </div>
    </fieldset>
  );
}
