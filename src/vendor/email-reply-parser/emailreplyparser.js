/*
 * This file is part of email-reply-parser
 *
 * Copyright (c) 2025 Crisp IM SAS
 * All rights belong to Crisp IM SAS
 */
/**************************************************************************
 * IMPORTS
 ***************************************************************************/
// PROJECT: LIB
import EmailParser from "./parser/emailparser.js";
/**
 * EmailReplyParser
 */
class EmailReplyParser {
    /**
     * Parse an email
     */
    read(text) {
        return new EmailParser().parse(text);
    }
    /**
     * Parse a reply
     */
    parseReply(text) {
        return this.read(text).getVisibleText();
    }
    /**
     * Parse a replied email
     */
    parseReplied(text) {
        return this.read(text).getQuotedText();
    }
}
export default EmailReplyParser;
