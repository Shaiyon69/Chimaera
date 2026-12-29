//! What one message carries on the wire: `Content` plus fields older apps skip, in the same
//! encrypted JSON.

use serde::{Deserialize, Deserializer, Serialize};
use shaiyon_ratchet::{Content, Error};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Body {
    #[serde(flatten)]
    pub content: Content,
    #[serde(flatten)]
    pub extras: Extras,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Extras {
    /// Milliseconds since the Unix epoch. An edit or a reaction carries its message's time.
    #[serde(default, deserialize_with = "or_none", skip_serializing_if = "Option::is_none")]
    pub expires_at: Option<i64>,
    #[serde(default, deserialize_with = "or_none", skip_serializing_if = "Option::is_none")]
    pub preview: Option<LinkPreview>,
    /// Makes a reaction pin its message for everyone in the chat, or with `remove` unpin it. An
    /// older app just shows the emoji.
    #[serde(default, deserialize_with = "or_none", skip_serializing_if = "Option::is_none")]
    pub pin: Option<bool>,
    /// Makes an edit take its message away for everyone. An older app just empties the text.
    #[serde(default, deserialize_with = "or_none", skip_serializing_if = "Option::is_none")]
    pub unsend: Option<bool>,
    /// Makes a message the record of a call. An older app shows the text, which says the same.
    #[serde(default, deserialize_with = "or_none", skip_serializing_if = "Option::is_none")]
    pub call: Option<CallRecord>,
    /// The text or file was someone else's message first. An older app shows it unmarked.
    #[serde(default, deserialize_with = "or_none", skip_serializing_if = "Option::is_none")]
    pub forwarded: Option<bool>,
}

/// A call that is over, written by whoever started it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct CallRecord {
    pub video: bool,
    /// How long they talked; none when nobody answered.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub seconds: Option<u32>,
    /// When it began to ring, milliseconds since the Unix epoch.
    pub at: i64,
}

/// A link card. The sender fetched it, so reading a message never contacts the site.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct LinkPreview {
    pub url: String,
    pub title: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub site: String,
    /// A small JPEG, base64.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image: Option<String>,
}

/// A field this app cannot read costs the field, not the message.
fn or_none<'de, D: Deserializer<'de>, T: serde::de::DeserializeOwned>(d: D) -> Result<Option<T>, D::Error> {
    Ok(serde_json::from_value(serde_json::Value::deserialize(d)?).unwrap_or_default())
}

impl Body {
    pub fn to_bytes(&self) -> Vec<u8> {
        serde_json::to_vec(self).expect("a body has only string keys")
    }

    pub fn from_bytes(bytes: &[u8]) -> Result<Self, Error> {
        serde_json::from_slice(bytes).map_err(|_| Error::Malformed)
    }

    /// The message this takes away for everyone, if it is an unsend.
    pub fn unsends(&self) -> Option<&str> {
        match &self.content {
            Content::Edit { target, .. } if self.extras.unsend == Some(true) => Some(target),
            _ => None,
        }
    }

    /// Whether the server gets a `messages` row for this, which marks the chat unread and notifies.
    /// A call has done that by ringing.
    pub fn is_visible(&self) -> bool {
        matches!(self.content, Content::Message { .. }) && self.extras.call.is_none()
    }

    pub fn is_expired(&self, now: i64) -> bool {
        self.extras.expires_at.is_some_and(|at| at <= now)
    }
}

impl From<Content> for Body {
    fn from(content: Content) -> Self {
        Self { content, extras: Extras::default() }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_older_app_reads_the_content_and_this_one_reads_older_messages() {
        let content = Content::Message { text: "hi".into(), reply_to: Some("m1".into()), files: vec![], spoiler: false };
        let preview = LinkPreview { url: "https://a.b".into(), title: "A".into(), ..Default::default() };
        let body = Body { content: content.clone(), extras: Extras { expires_at: Some(5), preview: Some(preview), ..Default::default() } };
        assert_eq!(Content::from_bytes(&body.to_bytes()).unwrap(), content);
        assert_eq!(Body::from_bytes(&body.to_bytes()).unwrap(), body);
        assert_eq!(Body::from_bytes(&content.to_bytes()).unwrap(), content.into());
    }

    #[test]
    fn a_broken_extra_or_a_newer_type_does_not_lose_the_message() {
        let body = Body::from_bytes(br#"{"type":"message","text":"hi","expires_at":7,"preview":{"url":3}}"#).unwrap();
        assert_eq!(body.extras, Extras { expires_at: Some(7), ..Default::default() });
        assert_eq!(Body::from_bytes(br#"{"type":"poll","x":1}"#).unwrap().content, Content::Unknown);
    }
}
